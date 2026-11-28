-- CodeMentor AI core schema
-- Apply with the Supabase SQL editor or Supabase CLI after linking a project.
-- No user activity is seeded; analytics must come from real user records.

create extension if not exists pgcrypto;

create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null default 'Learner' check (char_length(display_name) between 1 and 80),
  avatar_path text,
  preferred_language text not null default 'Python' check (preferred_language in ('Python','Java','C','C++','JavaScript','TypeScript','HTML','CSS')),
  daily_goal_minutes integer not null default 15 check (daily_goal_minutes between 1 and 1440),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, display_name)
  values (new.id, coalesce(nullif(left(new.raw_user_meta_data ->> 'display_name', 80), ''), 'Learner'))
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
after insert on auth.users
for each row execute procedure public.handle_new_user();

create table if not exists public.coding_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  activity_type text not null check (activity_type in ('explain','debug','challenge','quiz','practice')),
  language text not null check (language in ('Python','Java','C','C++','JavaScript','TypeScript','HTML','CSS')),
  duration_seconds integer not null default 0 check (duration_seconds between 0 and 86400),
  outcome text check (outcome in ('completed','attempted','solved','reviewed')),
  metadata jsonb not null default '{}'::jsonb check (pg_column_size(metadata) <= 8192),
  created_at timestamptz not null default now()
);
create index if not exists coding_sessions_user_created_idx on public.coding_sessions(user_id, created_at desc);
create index if not exists coding_sessions_user_language_idx on public.coding_sessions(user_id, language);

create table if not exists public.code_explanations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  session_id uuid references public.coding_sessions(id) on delete set null,
  language text not null check (language in ('Python','Java','C','C++','JavaScript','TypeScript','HTML','CSS')),
  source_code text not null check (char_length(source_code) between 1 and 50000),
  explanation jsonb not null check (pg_column_size(explanation) <= 65536),
  created_at timestamptz not null default now()
);
create index if not exists code_explanations_user_created_idx on public.code_explanations(user_id, created_at desc);
create index if not exists code_explanations_session_idx on public.code_explanations(session_id);

create table if not exists public.debugging_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  session_id uuid references public.coding_sessions(id) on delete set null,
  language text not null check (language in ('Python','Java','C','C++','JavaScript','TypeScript','HTML','CSS')),
  source_code text not null check (char_length(source_code) between 1 and 50000),
  error_message text not null default '' check (char_length(error_message) <= 12000),
  diagnosis jsonb not null check (pg_column_size(diagnosis) <= 65536),
  created_at timestamptz not null default now()
);
create index if not exists debugging_sessions_user_created_idx on public.debugging_sessions(user_id, created_at desc);
create index if not exists debugging_sessions_session_idx on public.debugging_sessions(session_id);

create table if not exists public.challenges (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  language text not null check (language in ('Python','Java','C','C++','JavaScript','TypeScript')),
  topic text not null check (char_length(topic) between 1 and 80),
  difficulty text not null check (difficulty in ('beginner','intermediate','advanced')),
  title text not null check (char_length(title) between 1 and 160),
  problem_statement text not null check (char_length(problem_statement) between 1 and 12000),
  constraints jsonb not null default '[]'::jsonb,
  examples jsonb not null default '[]'::jsonb,
  hints jsonb not null default '[]'::jsonb,
  test_cases jsonb not null default '[]'::jsonb,
  solution jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, user_id),
  check (pg_column_size(constraints) + pg_column_size(examples) + pg_column_size(hints) + pg_column_size(test_cases) <= 32768)
);
create index if not exists challenges_user_created_idx on public.challenges(user_id, created_at desc);
create index if not exists challenges_user_topic_idx on public.challenges(user_id, topic);

create table if not exists public.challenge_submissions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  challenge_id uuid not null,
  language text not null check (language in ('Python','Java','C','C++','JavaScript','TypeScript')),
  source_code text not null check (char_length(source_code) between 1 and 50000),
  feedback jsonb,
  status text not null default 'submitted' check (status in ('submitted','reviewed','solved','needs_work')),
  duration_seconds integer not null default 0 check (duration_seconds between 0 and 86400),
  created_at timestamptz not null default now(),
  foreign key (challenge_id, user_id) references public.challenges(id, user_id) on delete cascade
);
create index if not exists challenge_submissions_user_created_idx on public.challenge_submissions(user_id, created_at desc);
create index if not exists challenge_submissions_challenge_idx on public.challenge_submissions(challenge_id, created_at desc);

create table if not exists public.quizzes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  language text not null check (language in ('Python','Java','C','C++','JavaScript','TypeScript')),
  topic text not null check (char_length(topic) between 1 and 80),
  difficulty text not null check (difficulty in ('beginner','intermediate','advanced')),
  title text not null check (char_length(title) between 1 and 160),
  created_at timestamptz not null default now(),
  unique (id, user_id)
);
create index if not exists quizzes_user_created_idx on public.quizzes(user_id, created_at desc);

create table if not exists public.quiz_questions (
  id uuid primary key default gen_random_uuid(),
  quiz_id uuid not null references public.quizzes(id) on delete cascade,
  ordinal smallint not null check (ordinal between 1 and 50),
  prompt text not null check (char_length(prompt) between 1 and 4000),
  options jsonb not null check (jsonb_typeof(options) = 'array' and jsonb_array_length(options) between 2 and 8),
  correct_answer smallint not null check (correct_answer between 0 and 7),
  explanation text not null check (char_length(explanation) between 1 and 4000),
  created_at timestamptz not null default now(),
  unique (quiz_id, ordinal),
  check (correct_answer < jsonb_array_length(options))
);
create index if not exists quiz_questions_quiz_idx on public.quiz_questions(quiz_id, ordinal);

create table if not exists public.quiz_attempts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  quiz_id uuid not null,
  answers jsonb not null default '{}'::jsonb check (jsonb_typeof(answers) = 'object' and pg_column_size(answers) <= 8192),
  score_percent numeric(5,2) not null check (score_percent between 0 and 100),
  correct_count smallint not null check (correct_count >= 0),
  question_count smallint not null check (question_count between 1 and 50 and correct_count <= question_count),
  duration_seconds integer not null default 0 check (duration_seconds between 0 and 86400),
  submitted_at timestamptz not null default now(),
  foreign key (quiz_id, user_id) references public.quizzes(id, user_id) on delete cascade
);
create index if not exists quiz_attempts_user_submitted_idx on public.quiz_attempts(user_id, submitted_at desc);
create index if not exists quiz_attempts_quiz_idx on public.quiz_attempts(quiz_id, submitted_at desc);

create table if not exists public.user_progress (
  user_id uuid not null references auth.users(id) on delete cascade,
  language text not null check (language in ('Python','Java','C','C++','JavaScript','TypeScript','HTML','CSS')),
  topic text not null check (char_length(topic) between 1 and 80),
  sessions_count integer not null default 0 check (sessions_count >= 0),
  problems_attempted integer not null default 0 check (problems_attempted >= 0),
  problems_solved integer not null default 0 check (problems_solved <= problems_attempted),
  quiz_count integer not null default 0 check (quiz_count >= 0),
  average_quiz_score numeric(5,2) check (average_quiz_score between 0 and 100),
  updated_at timestamptz not null default now(),
  primary key (user_id, language, topic)
);
create index if not exists user_progress_user_updated_idx on public.user_progress(user_id, updated_at desc);

create table if not exists public.achievements (
  id uuid primary key default gen_random_uuid(),
  code text not null unique check (code ~ '^[a-z0-9_-]{2,60}$'),
  title text not null check (char_length(title) between 1 and 100),
  description text not null check (char_length(description) between 1 and 500),
  rule jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create table if not exists public.user_achievements (
  user_id uuid not null references auth.users(id) on delete cascade,
  achievement_id uuid not null references public.achievements(id) on delete cascade,
  earned_at timestamptz not null default now(),
  primary key (user_id, achievement_id)
);
create index if not exists user_achievements_user_earned_idx on public.user_achievements(user_id, earned_at desc);

-- Keep update timestamps current.
drop trigger if exists profiles_set_updated_at on public.profiles;
create trigger profiles_set_updated_at before update on public.profiles for each row execute procedure public.set_updated_at();
drop trigger if exists challenges_set_updated_at on public.challenges;
create trigger challenges_set_updated_at before update on public.challenges for each row execute procedure public.set_updated_at();

-- Enable RLS everywhere. End users cannot write trusted quiz answer keys, achievement rules,
-- aggregate progress, or earned achievements directly; backend flows will own those writes.
alter table public.profiles enable row level security;
alter table public.coding_sessions enable row level security;
alter table public.code_explanations enable row level security;
alter table public.debugging_sessions enable row level security;
alter table public.challenges enable row level security;
alter table public.challenge_submissions enable row level security;
alter table public.quizzes enable row level security;
alter table public.quiz_questions enable row level security;
alter table public.quiz_attempts enable row level security;
alter table public.user_progress enable row level security;
alter table public.achievements enable row level security;
alter table public.user_achievements enable row level security;

-- Remove old policies to keep this migration safe to re-run in a development project.
drop policy if exists "profiles_select_own" on public.profiles;
drop policy if exists "profiles_update_own" on public.profiles;
create policy "profiles_select_own" on public.profiles for select to authenticated using (id = (select auth.uid()));
create policy "profiles_update_own" on public.profiles for update to authenticated using (id = (select auth.uid())) with check (id = (select auth.uid()));

drop policy if exists "coding_sessions_own" on public.coding_sessions;
create policy "coding_sessions_own" on public.coding_sessions for all to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
drop policy if exists "code_explanations_own" on public.code_explanations;
create policy "code_explanations_own" on public.code_explanations for all to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
drop policy if exists "debugging_sessions_own" on public.debugging_sessions;
create policy "debugging_sessions_own" on public.debugging_sessions for all to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
drop policy if exists "challenges_own" on public.challenges;
create policy "challenges_own" on public.challenges for all to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
drop policy if exists "challenge_submissions_own" on public.challenge_submissions;
create policy "challenge_submissions_own" on public.challenge_submissions for all to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
drop policy if exists "quizzes_own" on public.quizzes;
create policy "quizzes_own" on public.quizzes for all to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

drop policy if exists "quiz_questions_select_own_quiz" on public.quiz_questions;
create policy "quiz_questions_select_own_quiz" on public.quiz_questions for select to authenticated using (
  exists (select 1 from public.quizzes q where q.id = quiz_id and q.user_id = (select auth.uid()))
);
-- No client policy permits inserting/updating quiz questions or answer keys.

drop policy if exists "quiz_attempts_own" on public.quiz_attempts;
drop policy if exists "quiz_attempts_select_own" on public.quiz_attempts;
create policy "quiz_attempts_select_own" on public.quiz_attempts for select to authenticated using (user_id = (select auth.uid()));
drop policy if exists "user_progress_select_own" on public.user_progress;
create policy "user_progress_select_own" on public.user_progress for select to authenticated using (user_id = (select auth.uid()));

drop policy if exists "achievements_read_authenticated" on public.achievements;
create policy "achievements_read_authenticated" on public.achievements for select to authenticated using (true);
drop policy if exists "user_achievements_select_own" on public.user_achievements;
create policy "user_achievements_select_own" on public.user_achievements for select to authenticated using (user_id = (select auth.uid()));

-- Explicit grants pair with RLS. No anonymous table access is granted.
revoke all privileges on table
  public.profiles,
  public.coding_sessions,
  public.code_explanations,
  public.debugging_sessions,
  public.challenges,
  public.challenge_submissions,
  public.quizzes,
  public.quiz_questions,
  public.quiz_attempts,
  public.user_progress,
  public.achievements,
  public.user_achievements
from anon, authenticated;

grant select, update on public.profiles to authenticated;
grant select, insert, update, delete on public.coding_sessions to authenticated;
grant select, insert, update, delete on public.code_explanations to authenticated;
grant select, insert, update, delete on public.debugging_sessions to authenticated;
grant select, insert, update, delete on public.challenges to authenticated;
grant select, insert, update, delete on public.challenge_submissions to authenticated;
grant select, insert, update, delete on public.quizzes to authenticated;
grant select (id, quiz_id, ordinal, prompt, options, created_at) on public.quiz_questions to authenticated;
grant select on public.quiz_attempts to authenticated;
grant select on public.user_progress to authenticated;
grant select on public.achievements to authenticated;
grant select on public.user_achievements to authenticated;

-- Auth signup trigger runs as the owning role; allow its narrow profile bootstrap operation.
grant usage on schema public to supabase_auth_admin;
grant insert on public.profiles to supabase_auth_admin;
grant execute on function public.handle_new_user() to supabase_auth_admin;

-- Only a trusted API may insert a score after server-side grading.
revoke insert, update, delete on public.quiz_attempts from authenticated;
