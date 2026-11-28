import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import pinoHttp from 'pino-http';
import pino from 'pino';
import { z } from 'zod';
import { createClient } from '@supabase/supabase-js';

const logger = pino();
const envSchema = z.object({
  PORT: z.coerce.number().int().positive().default(4000),
  FRONTEND_URL: z.string().url().default('http://localhost:5173'),
  SUPABASE_URL: z.string().url().optional(),
  SUPABASE_ANON_KEY: z.string().optional(),
  SUPABASE_SERVICE_ROLE_KEY: z.string().optional(),
  AI_API_KEY: z.string().optional(),
  AI_PROVIDER: z.enum(['gemini', 'openai-compatible']).default('gemini'),
  AI_MODEL: z.string().default('gemini-3.8-flash'),
  AI_TIMEOUT_MS: z.coerce.number().int().min(15_000).max(180_000).default(120_000),
  AI_API_URL: z.string().url().default('https://api.openai.com/v1/chat/completions'),
});
const parsed = envSchema.safeParse(process.env);
if (!parsed.success) {
  logger.error({ issues: parsed.error.flatten().fieldErrors }, 'Invalid server configuration');
  process.exit(1);
}
const config = parsed.data;
const supabase = config.SUPABASE_URL && config.SUPABASE_ANON_KEY
  ? createClient(config.SUPABASE_URL, config.SUPABASE_ANON_KEY, { auth: { persistSession: false, autoRefreshToken: false } })
  : null;
const app = express();
app.disable('x-powered-by');
app.use(helmet());
app.use(cors({ origin: config.FRONTEND_URL }));
app.use(express.json({ limit: '256kb' }));
app.use((pinoHttp as unknown as (options: { logger: pino.Logger; redact: string[] }) => express.RequestHandler)({ logger, redact: ['req.headers.authorization'] }));
app.use(rateLimit({ windowMs: 60_000, limit: 90, standardHeaders: 'draft-7', legacyHeaders: false }));

app.get('/api/health', (_req, res) => {
  res.json({ data: { status: 'ok', service: 'codementor-api', integrations: {
    supabase: Boolean(supabase), ai: Boolean(config.AI_API_KEY),
  } } });
});
app.get('/api/auth/me', async (req, res, next) => {
  try {
    const user = await authenticate(req, res);
    if (!user) return;
    const { data: profile, error } = await userDatabase(user.token).from('profiles')
      .select('display_name,avatar_path,preferred_language,daily_goal_minutes')
      .eq('id', user.id).maybeSingle();
    if (error) {
      logger.error({ dbCode: error.code }, 'Current-user profile lookup failed');
      return res.status(500).json({ error: { code: 'PROFILE_LOAD_FAILED', message: 'Could not load your account profile.' } });
    }
    return res.json({ data: { id: user.id, profile } });
  } catch (error) { next(error); }
});
app.get('/api/profile', async (req, res, next) => {
  try {
    const user = await authenticate(req, res);
    if (!user) return;
    const { data, error } = await userDatabase(user.token).from('profiles')
      .select('id,display_name,avatar_path,preferred_language,daily_goal_minutes,created_at,updated_at')
      .eq('id', user.id).maybeSingle();
    if (error) {
      logger.error({ dbCode: error.code }, 'Profile load failed');
      return res.status(500).json({ error: { code: 'PROFILE_LOAD_FAILED', message: 'Could not load your profile.' } });
    }
    return res.json({ data });
  } catch (error) { next(error); }
});
app.put('/api/profile', async (req, res, next) => {
  try {
    const user = await authenticate(req, res);
    if (!user) return;
    const parsed = profileUpdateSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: { code: 'INVALID_PROFILE', message: parsed.error.issues[0]?.message || 'Check the profile fields and try again.' } });
    const profileValues: Record<string, unknown> = { id: user.id };
    if (parsed.data.displayName !== undefined) profileValues.display_name = parsed.data.displayName;
    if (parsed.data.avatarPath !== undefined) profileValues.avatar_path = parsed.data.avatarPath;
    if (parsed.data.preferredLanguage !== undefined) profileValues.preferred_language = parsed.data.preferredLanguage;
    if (parsed.data.dailyGoalMinutes !== undefined) profileValues.daily_goal_minutes = parsed.data.dailyGoalMinutes;
    const { data, error } = await userDatabase(user.token).from('profiles').upsert(profileValues, { onConflict: 'id' })
      .select('id,display_name,avatar_path,preferred_language,daily_goal_minutes,created_at,updated_at').single();
    if (error || !data) {
      logger.error({ dbCode: error?.code }, 'Profile save failed');
      return res.status(500).json({ error: { code: 'PROFILE_SAVE_FAILED', message: 'Could not save your profile. Check that the profile migration and RLS policies are applied.' } });
    }
    return res.json({ data });
  } catch (error) { next(error); }
});
app.get('/api/sessions', async (req, res, next) => {
  try {
    const user = await authenticate(req, res);
    if (!user) return;
    const parsed = sessionListQuerySchema.safeParse(req.query);
    if (!parsed.success) return res.status(400).json({ error: { code: 'INVALID_QUERY', message: 'Session limit must be between 1 and 100.' } });
    let query = userDatabase(user.token).from('coding_sessions')
      .select('id,activity_type,language,duration_seconds,outcome,metadata,created_at')
      .eq('user_id', user.id).order('created_at', { ascending: false }).limit(parsed.data.limit);
    if (parsed.data.activityType) query = query.eq('activity_type', parsed.data.activityType);
    const { data, error } = await query;
    if (error) {
      logger.error({ dbCode: error.code }, 'Session history load failed');
      return res.status(500).json({ error: { code: 'SESSION_LOAD_FAILED', message: 'Could not load your session history.' } });
    }
    return res.json({ data: data || [] });
  } catch (error) { next(error); }
});
app.post('/api/sessions', async (req, res, next) => {
  try {
    const user = await authenticate(req, res);
    if (!user) return;
    const parsed = sessionCreateSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: { code: 'INVALID_SESSION', message: parsed.error.issues[0]?.message || 'Check the session fields and try again.' } });
    const input = parsed.data;
    const { data, error } = await userDatabase(user.token).from('coding_sessions').insert({
      user_id: user.id, activity_type: input.activityType, language: input.language,
      duration_seconds: input.durationSeconds, outcome: input.outcome, metadata: input.metadata,
    }).select('id,activity_type,language,duration_seconds,outcome,metadata,created_at').single();
    if (error || !data) {
      logger.error({ dbCode: error?.code }, 'Session creation failed');
      return res.status(500).json({ error: { code: 'SESSION_SAVE_FAILED', message: 'Could not save your learning session.' } });
    }
    return res.status(201).json({ data });
  } catch (error) { next(error); }
});
app.get('/api/challenges', async (req, res, next) => {
  try {
    const user = await authenticate(req, res);
    if (!user) return;
    const { data, error } = await userDatabase(user.token).from('challenges')
      .select('id,language,topic,difficulty,title,problem_statement,constraints,examples,hints,test_cases,created_at')
      .eq('user_id', user.id).order('created_at', { ascending: false }).limit(100);
    if (error) {
      logger.error({ dbCode: error.code }, 'Challenge history load failed');
      return res.status(500).json({ error: { code: 'CHALLENGE_LOAD_FAILED', message: 'Could not load your saved challenges.' } });
    }
    return res.json({ data: data || [] });
  } catch (error) { next(error); }
});
app.get('/api/ai/history', async (req, res, next) => {
  try {
    const user = await authenticate(req, res);
    if (!user) return;
    const parsed = aiHistoryQuerySchema.safeParse(req.query);
    if (!parsed.success) return res.status(400).json({ error: { code: 'INVALID_QUERY', message: 'Choose explain or debug history and a limit between 1 and 50.' } });
    const isDebug = parsed.data.type === 'debug';
    const table = isDebug ? 'debugging_sessions' : 'code_explanations';
    const columns = isDebug
      ? 'id,language,source_code,error_message,diagnosis,created_at'
      : 'id,language,source_code,explanation,created_at';
    const { data, error } = await userDatabase(user.token).from(table)
      .select(columns).eq('user_id', user.id).order('created_at', { ascending: false }).limit(parsed.data.limit);
    if (error) {
      logger.error({ dbCode: error.code, historyType: parsed.data.type }, 'AI history load failed');
      return res.status(500).json({ error: { code: 'AI_HISTORY_FAILED', message: 'Could not load your saved AI history.' } });
    }
    return res.json({ data: data || [] });
  } catch (error) { next(error); }
});
app.get('/api/quiz/history', async (req, res, next) => {
  try {
    const user = await authenticate(req, res);
    if (!user) return;
    const db = userDatabase(user.token);
    const { data: attempts, error } = await db.from('quiz_attempts')
      .select('id,quiz_id,score_percent,correct_count,question_count,duration_seconds,submitted_at')
      .eq('user_id', user.id).order('submitted_at', { ascending: false }).limit(100);
    if (error) {
      logger.error({ dbCode: error.code }, 'Quiz history load failed');
      return res.status(500).json({ error: { code: 'QUIZ_HISTORY_FAILED', message: 'Could not load your quiz history.' } });
    }
    const quizIds = [...new Set((attempts || []).map(attempt => attempt.quiz_id))];
    const { data: quizzes, error: quizError } = quizIds.length
      ? await db.from('quizzes').select('id,title,language,topic,difficulty').eq('user_id', user.id).in('id', quizIds)
      : { data: [], error: null };
    if (quizError) {
      logger.error({ dbCode: quizError.code }, 'Quiz history details load failed');
      return res.status(500).json({ error: { code: 'QUIZ_HISTORY_FAILED', message: 'Could not load quiz details.' } });
    }
    const quizById = new Map((quizzes || []).map(quiz => [quiz.id, quiz]));
    return res.json({ data: (attempts || []).map(attempt => ({ ...attempt, quiz: quizById.get(attempt.quiz_id) || null })) });
  } catch (error) { next(error); }
});
app.get(['/api/progress', '/api/progress/analytics'], async (req, res, next) => {
  try {
    const user = await authenticate(req, res);
    if (!user) return;
    const db = userDatabase(user.token);
    const timeZone = typeof req.query.timeZone === 'string' ? req.query.timeZone : 'UTC';
    let todayDate: string;
    try {
      const dateParts = new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date());
      const part = (type: string) => dateParts.find(item => item.type === type)?.value || '';
      todayDate = `${part('year')}-${part('month')}-${part('day')}`;
    } catch { return res.status(400).json({ error: { code: 'INVALID_TIME_ZONE', message: 'Use a valid browser timezone to load daily progress.' } }); }
    const weekStart = new Date(`${todayDate}T12:00:00Z`);
    weekStart.setUTCDate(weekStart.getUTCDate() - 6);
    const weekStartDate = weekStart.toISOString().slice(0, 10);
    const [sessionsResult, profileResult, timeResult] = await Promise.all([
      db.from('coding_sessions').select('id,activity_type,language,duration_seconds,outcome,metadata,created_at').eq('user_id', user.id).order('created_at', { ascending: false }).limit(100),
      db.from('profiles').select('daily_goal_minutes').eq('id', user.id).maybeSingle(),
      db.from('learning_time').select('activity_date,seconds').eq('user_id', user.id).gte('activity_date', weekStartDate).lte('activity_date', todayDate),
    ]);
    if (sessionsResult.error || profileResult.error || timeResult.error) {
      logger.error({ sessionDbCode: sessionsResult.error?.code, profileDbCode: profileResult.error?.code, timeDbCode: timeResult.error?.code }, 'Dashboard progress load failed');
      const message = timeResult.error?.code === '42P01' ? 'Apply migration 202611230002_learning_time_tracking.sql to enable daily time tracking.' : 'Could not load your dashboard activity.';
      return res.status(500).json({ error: { code: 'PROGRESS_LOAD_FAILED', message } });
    }
    const sessions = sessionsResult.data || [];
    const timeByDate = new Map((timeResult.data || []).map(item => [item.activity_date, item.seconds]));
    const todaySeconds = timeByDate.get(todayDate) || 0;
    const weeklyActivity = Array.from({ length: 7 }, (_, index) => {
      const date = new Date(`${weekStartDate}T12:00:00Z`); date.setUTCDate(date.getUTCDate() + index);
      const dateString = date.toISOString().slice(0, 10);
      const daySessions = sessions.filter(session => new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(session.created_at)) === dateString);
      return { date: dateString, label: new Intl.DateTimeFormat('en', { weekday: 'short', timeZone }).format(date), sessions: daySessions.length, minutes: Math.floor((timeByDate.get(dateString) || 0) / 60) };
    });
    return res.json({ data: { sessions, weeklyActivity, todaySeconds, todayMinutes: Math.floor(todaySeconds / 60), dailyGoalMinutes: profileResult.data?.daily_goal_minutes ?? 15, totalSessions: sessions.length } });
  } catch (error) { next(error); }
});
app.post('/api/progress/heartbeat', async (req, res, next) => {
  try {
    const user = await authenticate(req, res);
    if (!user) return;
    const parsed = learningHeartbeatSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: { code: 'INVALID_HEARTBEAT', message: parsed.error.issues[0]?.message || 'Invalid time heartbeat.' } });
    const db = userDatabase(user.token);
    const { data, error } = await db.rpc('record_learning_heartbeat', { p_activity_date: parsed.data.activityDate, p_reset: parsed.data.reset });
    if (error) {
      logger.error({ dbCode: error.code, dbMessage: error.message }, 'Learning-time heartbeat failed');
      const message = error.code === '42883' ? 'Apply migration 202611230002_learning_time_tracking.sql to enable daily time tracking.' : 'Could not save your active learning time.';
      return res.status(500).json({ error: { code: 'HEARTBEAT_SAVE_FAILED', message } });
    }
    return res.json({ data: { todaySeconds: Number(data) || 0 } });
  } catch (error) { next(error); }
});
app.get('/api/practice/problems', async (req, res, next) => {
  try {
    const user = await authenticate(req, res);
    if (!user) return;
    const parsedLanguage = practiceLanguageSchema.safeParse(req.query.language);
    if (!parsedLanguage.success) return res.status(400).json({ error: { code: 'LANGUAGE_REQUIRED', message: 'Choose a programming language before loading practice problems.' } });
    const language = parsedLanguage.data;
    const excluded = new Set(String(req.query.exclude || '').split(',').filter(id => /^[a-z0-9-]{3,80}$/.test(id)));
    const { data: previousSessions, error: historyError } = await userDatabase(user.token).from('coding_sessions')
      .select('metadata').eq('user_id', user.id).eq('activity_type', 'practice').order('created_at', { ascending: false }).limit(1000);
    if (historyError) {
      logger.error({ dbCode: historyError.code }, 'Could not read code-practice history');
      return res.status(500).json({ error: { code: 'PRACTICE_HISTORY_FAILED', message: 'Could not load your completed questions. Try again.' } });
    }
    const completedIds = new Set((previousSessions || []).map(session => session.metadata?.problemId).filter((id): id is string => typeof id === 'string'));
    let candidates = practiceProblemsFor(language).filter(problem => !excluded.has(problem.id) && !completedIds.has(problem.id));
    for (let i = candidates.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [candidates[i], candidates[j]] = [candidates[j], candidates[i]];
    }
    const problems = candidates.slice(0, Math.min(3, candidates.length)).map(({ reviewGuide: _reviewGuide, ...problem }) => problem);
    return res.json({ data: { problems, exhausted: problems.length === 0 } });
  } catch (error) { next(error); }
});
app.post('/api/practice/submit', async (req, res, next) => {
  try {
    const user = await authenticate(req, res);
    if (!user) return;
    const parsed = practiceSubmissionSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: { code: 'INVALID_REQUEST', message: parsed.error.issues[0]?.message || 'Invalid code submission.' } });
    const problem = practiceProblemsFor(parsed.data.language).find(item => item.id === parsed.data.problemId);
    if (!problem) return res.status(404).json({ error: { code: 'PRACTICE_NOT_FOUND', message: 'That coding problem is no longer available.' } });
    const rawReview = await requestAi('practice-review', {
      language: problem.language,
      problem: { title: problem.title, topic: problem.topic, prompt: problem.prompt, constraints: problem.constraints, examples: problem.examples, reviewGuide: problem.reviewGuide },
      submittedCode: parsed.data.code,
    });
    const review = practiceReviewSchema.safeParse(rawReview);
    if (!review.success) return res.status(502).json({ error: { code: 'AI_INVALID_PRACTICE_REVIEW', message: 'The AI returned feedback in an unexpected format. Try submitting again.' } });
    const db = userDatabase(user.token);
    const { error: sessionError } = await db.from('coding_sessions').insert({
      user_id: user.id, activity_type: 'practice', language: problem.language,
      duration_seconds: parsed.data.durationSeconds, outcome: review.data.correct ? 'solved' : 'attempted',
      metadata: { problemId: problem.id, title: problem.title, topic: problem.topic },
    });
    if (sessionError) logger.warn({ dbCode: sessionError.code }, 'Practice session could not be saved to progress');
    return res.json({ data: { ...review.data, execution: 'not_run', savedToProgress: !sessionError } });
  } catch (error) { next(error); }
});

const codeRequestSchema = z.object({
  language: z.enum(['Python','Java','C','C++','JavaScript','TypeScript','HTML','CSS']),
  code: z.string().trim().min(1).max(50_000),
  level: z.enum(['beginner','intermediate','advanced']).default('beginner'),
  errorMessage: z.string().max(12_000).optional(),
  durationSeconds: z.number().int().min(0).max(86_400).default(0),
});
const challengeRequestSchema = z.object({
  language: z.enum(['Python','Java','C','C++','JavaScript','TypeScript']),
  topic: z.string().trim().min(1).max(80),
  difficulty: z.enum(['beginner','intermediate','advanced']),
});
const quizRequestSchema = challengeRequestSchema;
const generatedQuizSchema = z.object({
  title: z.string().trim().min(1).max(160),
  questions: z.array(z.object({
    prompt: z.string().trim().min(1).max(4_000),
    options: z.array(z.string().trim().min(1).max(1_000)).min(2).max(8),
    correctAnswer: z.number().int().min(0).max(7),
    explanation: z.string().trim().min(1).max(4_000),
  })).min(3).max(10),
});
const quizSubmitSchema = z.object({
  quizId: z.string().uuid(),
  answers: z.record(z.string(), z.number().int().min(0).max(7)),
  durationSeconds: z.number().int().min(0).max(86_400).default(0),
});
const profileUpdateSchema = z.object({
  displayName: z.string().trim().min(1).max(80).optional(),
  avatarPath: z.string().trim().max(500).nullable().optional(),
  preferredLanguage: z.enum(['Python','Java','C','C++','JavaScript','TypeScript','HTML','CSS']).optional(),
  dailyGoalMinutes: z.number().int().min(1).max(1440).optional(),
}).strict().refine(value => Object.keys(value).length > 0, { message: 'Provide at least one profile field to update.' });
const sessionListQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(20),
  activityType: z.enum(['explain','debug','challenge','quiz','practice']).optional(),
});
const sessionCreateSchema = z.object({
  activityType: z.enum(['explain','debug','challenge','quiz','practice']),
  language: z.enum(['Python','Java','C','C++','JavaScript','TypeScript','HTML','CSS']),
  durationSeconds: z.number().int().min(0).max(86_400).default(0),
  outcome: z.enum(['completed','attempted','solved','reviewed']).default('completed'),
  metadata: z.record(z.string(), z.unknown()).default({}),
}).strict();
const aiHistoryQuerySchema = z.object({
  type: z.enum(['explain','debug']),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});
const practiceSubmissionSchema = z.object({
  problemId: z.string().regex(/^[a-z0-9-]{3,80}$/),
  language: z.enum(['Python','Java','C','C++','JavaScript','TypeScript']),
  code: z.string().trim().min(1).max(50_000),
  durationSeconds: z.number().int().min(0).max(86_400).default(0),
});
const practiceReviewSchema = z.object({
  correct: z.boolean(),
  summary: z.string().trim().min(1).max(500),
  feedback: z.string().trim().min(1).max(2_000),
  nextHint: z.string().trim().max(500).optional(),
});
const learningHeartbeatSchema = z.object({
  activityDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  reset: z.boolean().default(false),
});
const practiceLanguageSchema = z.enum(['Python','Java','C','C++','JavaScript','TypeScript']);
type PracticeLanguage = z.infer<typeof practiceLanguageSchema>;
type PracticeTask = { slug:string; title:string; topic:string; difficulty:'beginner'|'intermediate'; prompt:string; constraints:string[]; examples:{input:string;output:string}[]; reviewGuide:string; starterCode:Record<PracticeLanguage,string> };
const practiceTasks: PracticeTask[] = [
  {
    slug:'sum-numbers', title:'Sum the numbers', topic:'Arrays and loops', difficulty:'beginner',
    prompt:'Write a function that receives a list or array of integers and returns their total. An empty list should return 0.',
    constraints:['The list contains at most 100 integers.','Each integer is between -1,000 and 1,000.'],
    examples:[{input:'[2, -1, 5]',output:'6'},{input:'[]',output:'0'}],
    reviewGuide:'Iterate over the input and accumulate every value. Return zero for an empty input. Check negative values.',
    starterCode:{
      Python:'def sum_numbers(numbers: list[int]) -> int:\n    # Return the sum of all numbers.\n    pass',
      JavaScript:'function sumNumbers(numbers) {\n  // Return the sum of all numbers.\n}',
      TypeScript:'function sumNumbers(numbers: number[]): number {\n  // Return the sum of all numbers.\n  return 0;\n}',
      C:'int sum_numbers(const int numbers[], int length) {\n    // Return the sum of all numbers.\n    return 0;\n}',
      'C++':'#include <vector>\n\nint sumNumbers(const std::vector<int>& numbers) {\n    // Return the sum of all numbers.\n    return 0;\n}',
      Java:'static int sumNumbers(int[] numbers) {\n    // Return the sum of all numbers.\n    return 0;\n}',
    },
  },
  {
    slug:'count-even', title:'Count even numbers', topic:'Loops and conditionals', difficulty:'beginner',
    prompt:'Write a function that returns how many integers in the input list or array are even. Zero is even.',
    constraints:['The list contains at most 100 integers.','Each integer is between -1,000 and 1,000.'],
    examples:[{input:'[2, 5, 8, 9]',output:'2'},{input:'[-4, 0, 3]',output:'2'}],
    reviewGuide:'Visit each value, check whether its remainder when divided by two is zero, and count matching values. Negative even numbers and zero count as even.',
    starterCode:{
      Python:'def count_even(numbers: list[int]) -> int:\n    # Count values divisible by 2.\n    pass',
      JavaScript:'function countEven(numbers) {\n  // Count values divisible by 2.\n}',
      TypeScript:'function countEven(numbers: number[]): number {\n  // Count values divisible by 2.\n  return 0;\n}',
      C:'int count_even(const int numbers[], int length) {\n    // Count values divisible by 2.\n    return 0;\n}',
      'C++':'#include <vector>\n\nint countEven(const std::vector<int>& numbers) {\n    // Count values divisible by 2.\n    return 0;\n}',
      Java:'static int countEven(int[] numbers) {\n    // Count values divisible by 2.\n    return 0;\n}',
    },
  },
  {
    slug:'find-maximum', title:'Find the largest number', topic:'Arrays and comparisons', difficulty:'beginner',
    prompt:'Write a function that returns the largest integer in a non-empty list or array.',
    constraints:['The input contains at least one and at most 100 integers.','Each integer is between -1,000 and 1,000.'],
    examples:[{input:'[3, -4, 9, 2]',output:'9'},{input:'[-7]',output:'-7'}],
    reviewGuide:'Initialize the current maximum from an actual input value, compare the remaining values, and return the largest. Handle a one-item list and all-negative values.',
    starterCode:{
      Python:'def find_maximum(numbers: list[int]) -> int:\n    # Return the largest number.\n    pass',
      JavaScript:'function findMaximum(numbers) {\n  // Return the largest number.\n}',
      TypeScript:'function findMaximum(numbers: number[]): number {\n  // Return the largest number.\n  return 0;\n}',
      C:'int find_maximum(const int numbers[], int length) {\n    // The input is non-empty.\n    return 0;\n}',
      'C++':'#include <vector>\n\nint findMaximum(const std::vector<int>& numbers) {\n    // The input is non-empty.\n    return 0;\n}',
      Java:'static int findMaximum(int[] numbers) {\n    // The input is non-empty.\n    return 0;\n}',
    },
  },
  {
    slug:'count-positive', title:'Count positive values', topic:'Loops and conditionals', difficulty:'beginner',
    prompt:'Write a function that returns how many integers in the input list or array are greater than zero. Zero is not positive.',
    constraints:['The list contains at most 100 integers.','Each integer is between -1,000 and 1,000.'],
    examples:[{input:'[-2, 0, 4, 7]',output:'2'},{input:'[-5, 0]',output:'0'}],
    reviewGuide:'Count values strictly greater than zero. Do not count zero or negative values; an empty input returns zero.',
    starterCode:{
      Python:'def count_positive(numbers: list[int]) -> int:\n    # Count values greater than zero.\n    pass',
      JavaScript:'function countPositive(numbers) {\n  // Count values greater than zero.\n}',
      TypeScript:'function countPositive(numbers: number[]): number {\n  // Count values greater than zero.\n  return 0;\n}',
      C:'int count_positive(const int numbers[], int length) {\n    // Count values greater than zero.\n    return 0;\n}',
      'C++':'#include <vector>\n\nint countPositive(const std::vector<int>& numbers) {\n    // Count values greater than zero.\n    return 0;\n}',
      Java:'static int countPositive(int[] numbers) {\n    // Count values greater than zero.\n    return 0;\n}',
    },
  },
  {
    slug:'count-occurrences', title:'Count target occurrences', topic:'Arrays and searching', difficulty:'beginner',
    prompt:'Write a function that counts how many times target appears in the input list or array.',
    constraints:['The list contains at most 100 integers.','Each integer is between -1,000 and 1,000.'],
    examples:[{input:'numbers = [3, 1, 3, 3], target = 3',output:'3'},{input:'numbers = [2, 4], target = 5',output:'0'}],
    reviewGuide:'Visit each input value and increment the count only when it equals target. Return zero if there are no matches.',
    starterCode:{
      Python:'def count_occurrences(numbers: list[int], target: int) -> int:\n    # Count values equal to target.\n    pass',
      JavaScript:'function countOccurrences(numbers, target) {\n  // Count values equal to target.\n}',
      TypeScript:'function countOccurrences(numbers: number[], target: number): number {\n  // Count values equal to target.\n  return 0;\n}',
      C:'int count_occurrences(const int numbers[], int length, int target) {\n    // Count values equal to target.\n    return 0;\n}',
      'C++':'#include <vector>\n\nint countOccurrences(const std::vector<int>& numbers, int target) {\n    // Count values equal to target.\n    return 0;\n}',
      Java:'static int countOccurrences(int[] numbers, int target) {\n    // Count values equal to target.\n    return 0;\n}',
    },
  },
  {
    slug:'factorial', title:'Calculate a factorial', topic:'Loops and arithmetic', difficulty:'beginner',
    prompt:'Write a function that returns n factorial (n!), the product of all integers from 1 through n. By definition, 0! is 1.',
    constraints:['0 <= n <= 12.'],
    examples:[{input:'n = 5',output:'120'},{input:'n = 0',output:'1'}],
    reviewGuide:'Start with a product of one and multiply by each integer from 1 through n. The loop should leave the product as one when n is zero.',
    starterCode:{
      Python:'def factorial(n: int) -> int:\n    # Return n factorial.\n    pass',
      JavaScript:'function factorial(n) {\n  // Return n factorial.\n}',
      TypeScript:'function factorial(n: number): number {\n  // Return n factorial.\n  return 1;\n}',
      C:'int factorial(int n) {\n    // Return n factorial.\n    return 1;\n}',
      'C++':'int factorial(int n) {\n    // Return n factorial.\n    return 1;\n}',
      Java:'static int factorial(int n) {\n    // Return n factorial.\n    return 1;\n}',
    },
  },
];
function practiceProblemsFor(language:PracticeLanguage) {
  return practiceTasks.map(({starterCode, ...task}) => ({
    ...task,
    id:task.slug + '-' + language.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
    language,
    starterCode:starterCode[language],
  }));
}const generatedChallengeSchema = z.string().trim().min(100).max(24_000);
const challengeSubmissionSchema = z.object({
  challengeId: z.string().uuid(),
  language: z.enum(['Python','Java','C','C++','JavaScript','TypeScript']),
  code: z.string().trim().min(1).max(50_000),
});
const challengeFeedbackSchema = z.object({
  summary: z.string().min(1).max(4_000),
  strengths: z.array(z.string().max(1_000)).max(8),
  improvements: z.array(z.string().max(1_000)).max(8),
  nextStep: z.string().min(1).max(2_000),
  status: z.enum(['reviewed','solved','needs_work']),
});
const bearerSchema = z.string().regex(/^Bearer\s+\S+$/i);
function isPlainTextResponse(mode: 'explain' | 'debug' | 'challenge' | 'challenge-review' | 'practice-review' | 'quiz') { return mode === 'challenge' || mode === 'explain'; }
function parseChallengeMarkdown(markdown: string) {
  const title = markdown.match(/^#\s+(.+)$/m)?.[1]?.trim().slice(0, 160) || 'Coding challenge';
  const starterCode = markdown.match(/```(?:[\w+#.-]+)?\s*\n([\s\S]*?)```/)?.[1]?.trim() || '';
  const section = (name: string) => {
    const match = markdown.match(new RegExp(`^##\\s+${name}\\s*$([\\s\\S]*?)(?=^##\\s+|\\s*$)`, 'im'));
    return match?.[1]?.trim() || '';
  };
  const examplesText = section('Examples');
  const examples = [...examplesText.matchAll(/(?:Example\s*\d*\s*:?\s*)?Input\s*:?\s*`?([^\n`]+)`?\s*\n\s*Output\s*:?\s*`?([^\n`]+)`?(?:\s*\n\s*Explanation\s*:?\s*([^\n]+))?/gi)]
    .slice(0, 5).map(match => ({ input: match[1].trim(), output: match[2].trim(), ...(match[3] ? { explanation: match[3].trim() } : {}) }));
  const listItems = (text: string) => text.split(/\r?\n/).map(line => line.match(/^\s*(?:[-*•]|\d+[.)])\s+(.+)$/)?.[1]?.trim()).filter((line): line is string => Boolean(line)).slice(0, 20);
  return {
    markdown,
    title,
    starterCode,
    problemStatement: section('Problem') || markdown.replace(/^#.*$/m, '').trim(),
    constraints: listItems(section('Constraints')),
    examples: examples.length ? examples : [{ input: 'See the examples in the challenge description', output: 'See the expected outputs in the challenge description' }],
    hints: listItems(section('Hints')),
  };
}

const duplicateQuestionStopWords = new Set(['a','an','and','are','as','at','be','by','for','from','given','how','in','is','it','of','on','or','should','that','the','this','to','using','what','when','which','with','write','you','your']);
function questionTokens(text: string) {
  return new Set((text.toLowerCase().match(/[a-z0-9]+/g) || []).filter(token => token.length > 2 && !duplicateQuestionStopWords.has(token)));
}
function questionSimilarity(left: string, right: string) {
  const a = questionTokens(left), b = questionTokens(right);
  if (!a.size || !b.size) return 0;
  const intersection = [...a].filter(token => b.has(token)).length;
  return intersection / (a.size + b.size - intersection);
}
function hasRepeatedQuestion(candidate: string, previous: string[], threshold = 0.82) {
  const normalized = candidate.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  return previous.some(item => normalized === item.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim() || questionSimilarity(candidate, item) >= threshold);
}

async function authenticate(req: Request, res: Response): Promise<{ id: string; token: string } | null> {
  if (!supabase) {
    res.status(503).json({ error: { code: 'SUPABASE_NOT_CONFIGURED', message: 'Backend auth is not configured. Set SUPABASE_URL and SUPABASE_ANON_KEY in backend/.env.' } });
    return null;
  }
  const parsedHeader = bearerSchema.safeParse(req.header('authorization'));
  if (!parsedHeader.success) {
    res.status(401).json({ error: { code: 'AUTH_REQUIRED', message: 'Sign in to use this feature.' } });
    return null;
  }
  const token = parsedHeader.data.replace(/^Bearer\s+/i, '');
  let data: Awaited<ReturnType<typeof supabase.auth.getUser>>['data'];
  let error: Awaited<ReturnType<typeof supabase.auth.getUser>>['error'];
  try { ({ data, error } = await supabase.auth.getUser(token)); }
  catch {
    res.status(503).json({ error: { code: 'SUPABASE_AUTH_UNAVAILABLE', message: 'The backend could not reach Supabase Auth. Check the backend network and project URL.' } });
    return null;
  }
  if (error || !data.user) {
    res.status(401).json({ error: { code: 'INVALID_SESSION', message: 'Your session is invalid or expired. Sign in again.' } });
    return null;
  }
  return { id: data.user.id, token };
}

function userDatabase(token: string) {
  if (!config.SUPABASE_URL || !config.SUPABASE_ANON_KEY) throw Object.assign(new Error('Supabase database access is not configured in backend/.env.'), { statusCode: 503, code: 'SUPABASE_NOT_CONFIGURED' });
  return createClient(config.SUPABASE_URL, config.SUPABASE_ANON_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: `Bearer ${token}` } },
  });
}
function trustedDatabase() {
  if (!config.SUPABASE_URL || !config.SUPABASE_SERVICE_ROLE_KEY) throw Object.assign(new Error('Trusted quiz database access is not configured. Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in backend/.env.'), { statusCode: 503, code: 'SUPABASE_SERVICE_ROLE_NOT_CONFIGURED' });
  return createClient(config.SUPABASE_URL, config.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
}
async function recordCodingSession(db: ReturnType<typeof userDatabase> | ReturnType<typeof trustedDatabase>, input: {
  userId: string; activityType: 'explain' | 'debug' | 'challenge' | 'quiz' | 'practice'; language: string; durationSeconds?: number; outcome?: 'completed' | 'attempted' | 'solved' | 'reviewed'; metadata?: Record<string, unknown>;
}) {
  try {
    const { error } = await db.from('coding_sessions').insert({ user_id: input.userId, activity_type: input.activityType, language: input.language, duration_seconds: input.durationSeconds ?? 0, outcome: input.outcome ?? 'completed', metadata: input.metadata ?? {} });
    if (error) logger.warn({ dbCode: error.code, activityType: input.activityType }, 'Could not record coding session');
  } catch { logger.warn({ activityType: input.activityType }, 'Could not reach database to record coding session'); }
}

async function requestAi(mode: 'explain' | 'debug' | 'challenge' | 'challenge-review' | 'practice-review' | 'quiz', body: unknown) {
  if (!config.AI_API_KEY) throw Object.assign(new Error('AI provider is not configured. Add AI_API_KEY and AI_MODEL to backend/.env.'), { statusCode: 503, code: 'AI_NOT_CONFIGURED' });
  const systemPrompt = mode === 'explain'
    ? 'You are a patient programming mentor explaining code to a beginner. Return a clear, natural-language Markdown explanation, never JSON and never a JSON code block. Use concise headings: ## In plain English, ## How it works, ## Line-by-line walkthrough, ## Key concepts, and ## Complexity (only when meaningful). Explain what the supplied code actually does. Do not invent behavior and do not claim code was executed.'
    : mode === 'debug'
      ? 'You are a careful programming debugger. Return only valid JSON with keys: errorSummary (string), errorLocation (string), rootCause (string), correctedCode (string), explanation (array of strings), preventionTips (array of strings). Be explicit when the error cannot be confirmed from the supplied information. Do not claim code was executed or tested.'
      : mode === 'practice-review'
        ? 'You are a careful coding exercise reviewer. Return valid JSON only with keys correct (boolean), summary (short string), feedback (beginner-friendly explanation), and optional nextHint (one hint, without giving the full solution). Judge the submitted source code only by static inspection against the problem, requirements, examples, and review guide. Do not execute, compile, or claim tests passed. Mark correct only when the implementation clearly meets the requirements and is not just the starter placeholder. Do not require a particular algorithm or formatting if the behavior is correct. If behavior is uncertain, mark incorrect and say why.'
      : mode === 'challenge-review'
        ? 'You are a supportive programming mentor reviewing a learner solution. Return only valid JSON with keys: summary (string), strengths (string array), improvements (string array), nextStep (string), status (reviewed|solved|needs_work). Compare the code with the problem and its examples. Do not reveal the reference solution. Do not claim the code was executed, compiled, or passed tests. Use status solved only if the submitted code clearly implements the requested behavior by inspection; otherwise choose reviewed or needs_work. Make feedback beginner-friendly and specific.'
        : mode === 'quiz'
          ? 'You create accurate programming quizzes. Return valid JSON only with keys title and questions. Make exactly 5 multiple-choice questions for the requested language, topic, and difficulty. Each question has prompt, options (exactly 4 strings), correctAnswer (zero-based integer index), and explanation. Use one unambiguous correct answer and concise beginner-friendly explanations. Do not repeat any item in avoidPreviousQuestions, and do not make multiple questions in this quiz test the same fact with only changed names or values. Check that correctAnswer points to the right option.'
          : 'You are a friendly programming mentor creating an original coding challenge for a learner. Respond in natural, readable Markdown prose only, never JSON and never a JSON code block. Use headings: # [short problem title], ## Problem, ## Input, ## Output, ## Constraints, ## Examples, ## Hints, ## Starter Code. Be clear and concise for a beginner. Include 1–2 internally consistent examples with input and output, 2–4 constraints, and 2 progressive hints. Include short starter code only for the requested language. Do not include a solution or answer key. Avoid every item in avoidPrevious, especially the same underlying problem with changed names, numbers, or wording. Keep it focused and solvable for the requested topic and difficulty. Do not claim code was executed.';
  const input = JSON.stringify(body);
  const isGemini = config.AI_PROVIDER === 'gemini';
  const requestUrl = isGemini
    ? `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(config.AI_MODEL)}:generateContent`
    : config.AI_API_URL;
  const requestOptions: RequestInit = {
    method: 'POST',
    headers: isGemini
      ? { 'x-goog-api-key': config.AI_API_KEY, 'Content-Type': 'application/json' }
      : { Authorization: `Bearer ${config.AI_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(isGemini ? {
      systemInstruction: { parts: [{ text: systemPrompt }] },
      contents: [{ role: 'user', parts: [{ text: input }] }],
      generationConfig: isPlainTextResponse(mode) ? { temperature: 0.5 } : { responseMimeType: 'application/json', temperature: 0.2 },
    } : {
      model: config.AI_MODEL,
      ...(isPlainTextResponse(mode) ? {} : { response_format: { type: 'json_object' } }),
      messages: [{ role: 'system', content: systemPrompt }, { role: 'user', content: input }],
      temperature: 0.2,
    }),
  };
  const timeoutMs = mode === 'challenge' ? 180_000 : mode === 'quiz' ? 150_000 : config.AI_TIMEOUT_MS;
  const fetchProvider = () => fetch(requestUrl, { ...requestOptions, signal: AbortSignal.timeout(timeoutMs) });
  let response: globalThis.Response;
  try {
    response = await fetchProvider();
    for (let retry = 0; isGemini && response.status === 503 && retry < 2; retry += 1) {
      let transient = false;
      try { transient = /UNAVAILABLE|overloaded|try again later/i.test(await response.clone().text()); } catch { /* don't retry an unknown provider response */ }
      if (!transient) break;
      const retryNumber = retry + 1;
      const delayMs = 1200 * (2 ** retry) + Math.floor(Math.random() * 300);
      logger.info({ provider: 'gemini', retry: retryNumber, delayMs }, 'Retrying a transient Gemini overload');
      await new Promise(resolve => setTimeout(resolve, delayMs));
      response = await fetchProvider();
    }
  } catch (error) {
    const timedOut = error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError');
    logger.warn({ provider: config.AI_PROVIDER, transportError: timedOut ? 'timeout' : 'connection' }, 'AI provider transport failed');
    throw Object.assign(new Error(timedOut
      ? `The ${isGemini ? 'Gemini' : 'AI provider'} request timed out after ${Math.round(timeoutMs / 1000)} seconds. Check provider availability and try again.`
      : 'The backend could not connect to Gemini. Check internet access, firewall, or proxy settings on the machine running the backend.'), { statusCode: 502, code: 'AI_TRANSPORT_ERROR' });
  }
  if (!response.ok) {
    logger.warn({ providerStatus: response.status }, 'AI provider rejected request');
    let providerErrorText = '';
    try { providerErrorText = await response.clone().text(); } catch { /* keep generic provider guidance */ }
    const quotaExhausted = /RESOURCE_EXHAUSTED|quota exceeded|limit:\s*0/i.test(providerErrorText);
    const providerTemporarilyUnavailable = /UNAVAILABLE|overloaded|try again later/i.test(providerErrorText);
    const safeMessage = response.status === 401
      ? `The ${isGemini ? 'Gemini' : 'AI provider'} API rejected the key. Check that AI_API_KEY is a fresh key for the selected provider.`
      : response.status === 403
        ? 'The API key does not have permission to use this model or endpoint.'
        : response.status === 429
          ? quotaExhausted
            ? 'Gemini reports that this project has exhausted its quota for the selected model. Check Google AI Studio quota and billing for the API key project, or use a model with available quota.'
            : 'Gemini is temporarily rate-limiting requests. Wait briefly before retrying; repeated retries may extend the limit.'
          : response.status === 400 || response.status === 404
            ? `The ${isGemini ? 'Gemini' : 'AI provider'} rejected the model or request format. Check AI_MODEL and provider configuration.`
            : response.status === 503
              ? providerTemporarilyUnavailable
                ? 'Gemini is temporarily unavailable or overloaded. Wait a minute and retry.'
                : 'Gemini returned HTTP 503. Check the model name and Google AI Studio status, then retry.'
              : 'The AI provider is temporarily unavailable. Try again later.';
    const status = response.status === 429 ? 429 : 502;
    throw Object.assign(new Error(`AI provider returned HTTP ${response.status}: ${safeMessage}`), { statusCode: status, code: response.status === 429 ? 'AI_RATE_LIMITED' : 'AI_UPSTREAM_ERROR' });
  }
  let envelope: unknown;
  try { envelope = await response.json(); }
  catch { throw Object.assign(new Error('Gemini returned an unreadable response. Try again.'), { statusCode: 502, code: 'AI_INVALID_RESPONSE' }); }
  let textContent: string | undefined;
  if (isGemini) {
    const parsed = z.object({ candidates: z.array(z.object({ content: z.object({ parts: z.array(z.object({ text: z.string() })) }) })).min(1) }).safeParse(envelope);
    if (parsed.success) textContent = parsed.data.candidates[0].content.parts.map(part => part.text).join('');
  } else {
    const parsed = z.object({ choices: z.array(z.object({ message: z.object({ content: z.string() }) })).min(1) }).safeParse(envelope);
    if (parsed.success) textContent = parsed.data.choices[0].message.content;
  }
  if (!textContent) throw Object.assign(new Error('AI provider returned an unexpected response format.'), { statusCode: 502, code: 'AI_INVALID_RESPONSE' });
  if (isPlainTextResponse(mode)) return textContent.trim();
  try { return JSON.parse(textContent) as unknown; }
  catch { throw Object.assign(new Error('AI provider returned malformed JSON. Try again.'), { statusCode: 502, code: 'AI_INVALID_RESPONSE' }); }
}

for (const mode of ['explain', 'debug'] as const) {
  app.post(`/api/ai/${mode}`, async (req, res, next) => {
    try {
      const user = await authenticate(req, res);
      if (!user) return;
      const parsedBody = codeRequestSchema.safeParse(req.body);
      if (!parsedBody.success) return res.status(400).json({ error: { code: 'INVALID_REQUEST', message: parsedBody.error.issues[0]?.message || 'Invalid request.' } });
      if (mode === 'debug' && !parsedBody.data.errorMessage) return res.status(400).json({ error: { code: 'ERROR_REQUIRED', message: 'Add the error message or traceback to debug this code.' } });
      const result = await requestAi(mode, parsedBody.data);
      const db = userDatabase(user.token);
      await recordCodingSession(db, { userId: user.id, activityType: mode, language: parsedBody.data.language, durationSeconds: parsedBody.data.durationSeconds, outcome: 'completed' });
      const { error: historyError } = mode === 'debug'
        ? await db.from('debugging_sessions').insert({ user_id: user.id, language: parsedBody.data.language, source_code: parsedBody.data.code, error_message: parsedBody.data.errorMessage || '', diagnosis: result })
        : await db.from('code_explanations').insert({ user_id: user.id, language: parsedBody.data.language, source_code: parsedBody.data.code, explanation: result });
      if (historyError) logger.warn({ dbCode: historyError.code, activityType: mode }, 'AI result could not be saved to history');
      return res.json({ data: { result, historySaved: !historyError } });
    } catch (error) { next(error); }
  });
}

app.post('/api/ai/challenges/generate', async (req, res, next) => {
  try {
    const user = await authenticate(req, res);
    if (!user) return;
    const parsed = challengeRequestSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: { code: 'INVALID_REQUEST', message: parsed.error.issues[0]?.message || 'Invalid challenge settings.' } });
    const db = userDatabase(user.token);
    const { data: previousChallenges, error: previousError } = await db.from('challenges')
      .select('title,problem_statement').eq('user_id', user.id).order('created_at', { ascending: false }).limit(100);
    if (previousError) {
      logger.error({ dbCode: previousError.code }, 'Could not read challenge history for duplicate prevention');
      return res.status(500).json({ error: { code: 'CHALLENGE_HISTORY_FAILED', message: 'Could not check your previous challenges. Try again.' } });
    }
    const priorChallenges = (previousChallenges || []).map(item => `${item.title}\n${item.problem_statement}`);
    let challenge: ReturnType<typeof parseChallengeMarkdown> | null = null;
    let avoidPrevious = priorChallenges.slice(0, 20);
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const raw = await requestAi('challenge', { ...parsed.data, avoidPrevious });
      const generated = generatedChallengeSchema.safeParse(raw);
      if (!generated.success) return res.status(502).json({ error: { code: 'AI_INVALID_CHALLENGE', message: 'Gemini returned a challenge with missing or invalid fields. Try generating again.' } });
      const candidate = parseChallengeMarkdown(generated.data);
      const content = `${candidate.title}\n${candidate.problemStatement}`;
      if (!hasRepeatedQuestion(content, priorChallenges, 0.78)) { challenge = candidate; break; }
      avoidPrevious = [...avoidPrevious, content].slice(-24);
      logger.info({ userId: user.id, attempt: attempt + 1 }, 'Discarding a repeated generated challenge');
    }
    if (!challenge) return res.status(409).json({ error: { code: 'FRESH_CHALLENGE_UNAVAILABLE', message: 'The AI repeated a recent challenge. Try another topic or generate again shortly.' } });
    const { data: saved, error } = await db.from('challenges').insert({
      user_id: user.id,
      language: parsed.data.language,
      topic: parsed.data.topic,
      difficulty: parsed.data.difficulty,
      title: challenge.title,
      problem_statement: challenge.problemStatement,
      constraints: challenge.constraints,
      examples: challenge.examples,
      hints: challenge.hints,
      test_cases: [],
      solution: null,
    }).select('id,language,topic,difficulty,title,problem_statement,constraints,examples,hints,test_cases,created_at').single();
    if (error || !saved) {
      logger.error({ dbCode: error?.code || 'NO_ROW' }, 'Challenge persistence failed');
      return res.status(500).json({ error: { code: 'CHALLENGE_SAVE_FAILED', message: 'The challenge was generated but could not be saved. Check that the database migration and RLS policies are applied.' } });
    }
    await recordCodingSession(db, { userId: user.id, activityType: 'challenge', language: parsed.data.language, outcome: 'completed', metadata: { challengeId: saved.id } });
    return res.status(201).json({ data: { ...saved, challenge_markdown: challenge.markdown, starterCode: challenge.starterCode } });
  } catch (error) { next(error); }
});
app.post('/api/ai/quiz/generate', async (req, res, next) => {
  try {
    const user = await authenticate(req, res);
    if (!user) return;
    const parsed = quizRequestSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: { code: 'INVALID_REQUEST', message: parsed.error.issues[0]?.message || 'Invalid quiz settings.' } });
    const db = userDatabase(user.token);
    const { data: previousQuestions, error: historyError } = await db.from('quiz_questions')
      .select('prompt').order('created_at', { ascending: false }).limit(500);
    if (historyError) {
      logger.error({ dbCode: historyError.code }, 'Could not read quiz history for duplicate prevention');
      return res.status(500).json({ error: { code: 'QUIZ_HISTORY_FAILED', message: 'Could not check your previous quiz questions. Try again.' } });
    }
    const priorQuestions = (previousQuestions || []).map(item => item.prompt);
    let avoidPrevious = priorQuestions.slice(0, 35);
    let generatedQuiz: z.infer<typeof generatedQuizSchema> | null = null;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const raw = await requestAi('quiz', { ...parsed.data, avoidPreviousQuestions: avoidPrevious });
      const generated = generatedQuizSchema.safeParse(raw);
      if (!generated.success || generated.data.questions.some(q => q.correctAnswer >= q.options.length)) {
        return res.status(502).json({ error: { code: 'AI_INVALID_QUIZ', message: 'Gemini returned an invalid quiz. Try generating again.' } });
      }
      const usedInBatch = [...priorQuestions];
      const repeats = generated.data.questions.some(question => {
        const repeated = hasRepeatedQuestion(question.prompt, usedInBatch, 0.78);
        usedInBatch.push(question.prompt);
        return repeated;
      });
      if (!repeats) { generatedQuiz = generated.data; break; }
      avoidPrevious = [...avoidPrevious, ...generated.data.questions.map(question => question.prompt)].slice(-45);
      logger.info({ userId: user.id, attempt: attempt + 1 }, 'Discarding repeated generated quiz questions');
    }
    if (!generatedQuiz) return res.status(409).json({ error: { code: 'FRESH_QUIZ_UNAVAILABLE', message: 'The AI repeated recent quiz questions. Try again shortly or choose another topic.' } });
    let trustedDb: ReturnType<typeof trustedDatabase>;
    try { trustedDb = trustedDatabase(); }
    catch (error) { return res.status(503).json({ error: { code: 'SUPABASE_SERVICE_ROLE_NOT_CONFIGURED', message: error instanceof Error ? error.message : 'Trusted database access is not configured.' } }); }
    const { data: quiz, error: quizError } = await db.from('quizzes').insert({
      user_id: user.id, language: parsed.data.language, topic: parsed.data.topic,
      difficulty: parsed.data.difficulty, title: generatedQuiz.title,
    }).select('id,title,language,topic,difficulty,created_at').single();
    if (quizError || !quiz) {
      logger.error({ dbCode: quizError?.code || 'NO_ROW', dbMessage: quizError?.message, dbDetails: quizError?.details, dbHint: quizError?.hint }, 'Quiz persistence failed');
      const message = quizError?.code === '42P01'
        ? 'The quizzes table is missing. Apply the initial Supabase migration to the project configured for this app.'
        : quizError?.code === '42501'
          ? 'Supabase denied access to the quiz table. Verify its authenticated-user grants and RLS policy.'
          : `The quiz record could not be saved${quizError?.code ? ` (${quizError.code})` : ''}. Check the backend log for the database detail.`;
      return res.status(500).json({ error: { code: 'QUIZ_SAVE_FAILED', message } });
    }
    const rows = generatedQuiz.questions.map((question, index) => ({
      quiz_id: quiz.id, ordinal: index + 1, prompt: question.prompt,
      options: question.options, correct_answer: question.correctAnswer,
      explanation: question.explanation,
    }));
    const { data: savedQuestions, error: questionsError } = await trustedDb.from('quiz_questions').insert(rows)
      .select('id,ordinal,prompt,options');
    if (questionsError || !savedQuestions) {
      logger.error({ dbCode: questionsError?.code || 'NO_ROWS', dbMessage: questionsError?.message, dbDetails: questionsError?.details, dbHint: questionsError?.hint }, 'Quiz questions persistence failed');
      await db.from('quizzes').delete().eq('id', quiz.id).eq('user_id', user.id);
      const message = questionsError?.code === '42P01'
        ? 'The quiz_questions table is missing. Apply the initial Supabase migration to this project.'
        : questionsError?.code === '42501'
          ? 'Supabase denied the backend quiz-question insert. Apply migration 202611230001_quiz_backend_grants.sql in the Supabase SQL Editor, then restart the backend.'
          : `Quiz questions could not be saved${questionsError?.code ? ` (${questionsError.code})` : ''}. Check the backend log for the database detail.`;
      return res.status(500).json({ error: { code: 'QUIZ_QUESTIONS_SAVE_FAILED', message } });
    }
    return res.status(201).json({ data: { ...quiz, questions: savedQuestions } });
  } catch (error) { next(error); }
});
app.post('/api/quiz/submit', async (req, res, next) => {
  try {
    const user = await authenticate(req, res);
    if (!user) return;
    const parsed = quizSubmitSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: { code: 'INVALID_REQUEST', message: parsed.error.issues[0]?.message || 'Invalid quiz answers.' } });
    let db: ReturnType<typeof trustedDatabase>;
    try { db = trustedDatabase(); }
    catch (error) { return res.status(503).json({ error: { code: 'SUPABASE_SERVICE_ROLE_NOT_CONFIGURED', message: error instanceof Error ? error.message : 'Trusted database access is not configured.' } }); }
    const { data: quiz, error: quizError } = await db.from('quizzes').select('id,language,topic').eq('id', parsed.data.quizId).eq('user_id', user.id).maybeSingle();
    if (quizError) {
      logger.error({ dbCode: quizError.code }, 'Quiz lookup failed');
      return res.status(500).json({ error: { code: 'QUIZ_LOOKUP_FAILED', message: 'Could not load this quiz. Please try again.' } });
    }
    if (!quiz) return res.status(404).json({ error: { code: 'QUIZ_NOT_FOUND', message: 'Quiz not found in your account. Generate it again and retry.' } });
    const { data: questions, error: questionError } = await db.from('quiz_questions').select('id,ordinal,prompt,options,correct_answer,explanation').eq('quiz_id', quiz.id).order('ordinal');
    if (questionError || !questions?.length) {
      logger.error({ dbCode: questionError?.code || 'NO_ROWS' }, 'Quiz grading lookup failed');
      return res.status(500).json({ error: { code: 'QUIZ_GRADING_UNAVAILABLE', message: 'Could not load the answer key for grading.' } });
    }
    const questionIds = new Set(questions.map(q => q.id));
    if (Object.keys(parsed.data.answers).some(id => !questionIds.has(id))) return res.status(400).json({ error: { code: 'INVALID_ANSWERS', message: 'Answers include a question outside this quiz.' } });
    if (questions.some(q => parsed.data.answers[q.id] !== undefined && parsed.data.answers[q.id] >= (q.options as unknown[]).length)) return res.status(400).json({ error: { code: 'INVALID_ANSWERS', message: 'One or more selected choices are invalid.' } });
    const correctCount = questions.reduce((count, q) => count + (parsed.data.answers[q.id] === q.correct_answer ? 1 : 0), 0);
    const scorePercent = Math.round((correctCount / questions.length) * 10_000) / 100;
    const { data: attempt, error: attemptError } = await db.from('quiz_attempts').insert({
      user_id: user.id, quiz_id: quiz.id, answers: parsed.data.answers,
      score_percent: scorePercent, correct_count: correctCount,
      question_count: questions.length, duration_seconds: parsed.data.durationSeconds,
    }).select('id,score_percent,correct_count,question_count,duration_seconds,submitted_at').single();
    if (attemptError || !attempt) {
      logger.error({ dbCode: attemptError?.code || 'NO_ROW' }, 'Quiz attempt persistence failed');
      return res.status(500).json({ error: { code: 'QUIZ_ATTEMPT_SAVE_FAILED', message: 'Your score could not be saved. Check the database migration and RLS policies.' } });
    }
    await recordCodingSession(db, { userId: user.id, activityType: 'quiz', language: quiz.language, durationSeconds: parsed.data.durationSeconds, outcome: 'completed', metadata: { quizId: quiz.id, scorePercent } });
    return res.status(201).json({ data: {
      ...attempt,
      questions: questions.map(q => ({ id: q.id, ordinal: q.ordinal, prompt: q.prompt, options: q.options, selectedAnswer: parsed.data.answers[q.id] ?? null, correctAnswer: q.correct_answer, explanation: q.explanation, isCorrect: parsed.data.answers[q.id] === q.correct_answer })),
    } });
  } catch (error) { next(error); }
});
app.post('/api/challenges/submit', async (req, res, next) => {
  try {
    const user = await authenticate(req, res);
    if (!user) return;
    const parsed = challengeSubmissionSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: { code: 'INVALID_REQUEST', message: parsed.error.issues[0]?.message || 'Invalid submission.' } });
    const db = userDatabase(user.token);
    const { data: challenge, error: challengeError } = await db.from('challenges')
      .select('id,language,title,problem_statement,constraints,examples')
      .eq('id', parsed.data.challengeId).eq('user_id', user.id).maybeSingle();
    if (challengeError) {
      logger.error({ dbCode: challengeError.code }, 'Challenge lookup failed');
      return res.status(500).json({ error: { code: 'CHALLENGE_LOOKUP_FAILED', message: 'Could not load this challenge. Please try again.' } });
    }
    if (!challenge) return res.status(404).json({ error: { code: 'CHALLENGE_NOT_FOUND', message: 'Challenge not found in your account. Generate it again and retry.' } });
    const rawFeedback = await requestAi('challenge-review', {
      language: parsed.data.language,
      challenge: { title: challenge.title, problemStatement: challenge.problem_statement, constraints: challenge.constraints, examples: challenge.examples },
      submittedCode: parsed.data.code,
    });
    const feedback = challengeFeedbackSchema.safeParse(rawFeedback);
    if (!feedback.success) return res.status(502).json({ error: { code: 'AI_INVALID_FEEDBACK', message: 'The AI returned feedback in an unexpected format. Please submit again.' } });
    const safeFeedback = { ...feedback.data, execution: 'not_run' as const };
    const { data: submission, error: saveError } = await db.from('challenge_submissions').insert({
      user_id: user.id,
      challenge_id: challenge.id,
      language: parsed.data.language,
      source_code: parsed.data.code,
      feedback: safeFeedback,
      status: feedback.data.status,
    }).select('id,challenge_id,feedback,status,created_at').single();
    if (saveError || !submission) {
      logger.error({ dbCode: saveError?.code || 'NO_ROW' }, 'Challenge submission persistence failed');
      return res.status(500).json({ error: { code: 'CHALLENGE_SUBMISSION_SAVE_FAILED', message: 'Feedback was prepared but could not be saved. Check the database migration and RLS policies.' } });
    }
    await recordCodingSession(db, { userId: user.id, activityType: 'challenge', language: parsed.data.language, outcome: feedback.data.status === 'solved' ? 'solved' : 'reviewed', metadata: { challengeId: challenge.id, submissionId: submission.id } });
    return res.status(201).json({ data: submission });
  } catch (error) { next(error); }
});
app.use((_req, res) => res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Endpoint not found.' } }));
app.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => {
  const known = error as Error & { statusCode?: number; code?: string };
  logger.error({ err: error }, 'Unhandled request error');
  res.status(known.statusCode || 500).json({ error: { code: known.code || 'INTERNAL_ERROR', message: known.statusCode ? known.message : 'An unexpected server error occurred.' } });
});

export { app };

if (process.env.NODE_ENV !== 'test') {
  app.listen(config.PORT, () => logger.info({ port: config.PORT }, 'CodeMentor API listening'));
}

