# CodeMentor AI — Architecture and Phase 1 Plan

## Product architecture

CodeMentor AI is a TypeScript monorepo with two independently deployable applications and Supabase-managed PostgreSQL/Auth/Storage. The browser talks to the Express REST API for AI and server-owned workflows. The browser uses the Supabase publishable/anon key only for authentication and RLS-protected user data. The API validates the user's Supabase access token, scopes database access to that user, validates payloads with Zod, and never executes submitted code.

### Frontend

- React + Vite + TypeScript; single-page application with public landing/auth screens and protected product screens.
- Tailwind CSS for responsive styling; Lucide React for icons; Recharts for analytics; Monaco Editor for code entry.
- Supabase browser client for sign-in, sign-up, recovery, session persistence, and directly permitted user-owned reads/writes under RLS.
- Typed API client sends the current access token to Express for AI requests and server-owned workflows.
- Feature pages: Dashboard, Explain, Debug, Challenges, Quiz, Analytics, Profile/Settings.

### Backend

- Express + TypeScript organized into routes, controllers, services, middleware, validators, config, and shared types.
- Supabase Auth JWT verification; use the verified user identity to enforce ownership. Prefer a user-scoped Supabase client carrying the user's JWT for user-owned CRUD so RLS remains active; reserve service-role access for narrowly defined administrative work, never expose it to the browser.
- Zod request validation, centralized errors, request logging, security headers, rate limits, and allowlisted CORS.
- AI provider/model/key configured by environment. Provider adapter uses structured JSON output where available, validates the result, and returns explicit configuration/upstream errors instead of canned content.
- No arbitrary source-code execution. Challenge submissions can receive AI review, clearly labeled as static feedback.

### Data flow

1. Supabase Auth issues a session to the browser.
2. Browser sends its bearer access token to protected Express routes.
3. Express verifies the token with Supabase Auth and validates request data.
4. Express calls the AI provider for explain/debug/generate/recommendation tasks, and persists the resulting record using user-scoped DB access.
5. Dashboard and history queries are filtered by authenticated user and protected again by RLS.

## Database schema plan

All user-owned rows use UUID primary keys, `user_id` foreign keys to `auth.users`, UTC `timestamptz` creation/update fields, owner indexes, and RLS policies that scope reads and writes to `auth.uid()`.

- `profiles`: one row per auth user; display name, avatar path, preferred language, learning goals, timestamps.
- `coding_sessions`: activity kind/language, duration, outcome and optional metadata; source for session counts, time, recent activity, and streak calculations.
- `code_explanations`: language, source code, structured explanation JSON, simplification state, optional linked coding session.
- `debugging_sessions`: language, source code, error text, structured diagnosis/correction JSON, optional linked session.
- `challenges`: generated prompt, language/topic/difficulty, constraints/examples/hints/test-case definitions, solution visibility; owner and timestamps.
- `challenge_submissions`: challenge/user, submitted source, AI feedback, status and duration; unique/index strategy supports history.
- `quizzes`: quiz configuration and generated question set metadata; private to owner.
- `quiz_questions`: quiz, ordinal, prompt, options, correct answer and explanation; constrain ordinal per quiz.
- `quiz_attempts`: quiz/user, answers JSON, score, duration, submitted timestamp; source for score analytics.
- `user_progress`: user/topic/language aggregates and goal values; update from actual sessions/submissions/attempts, not seeded fake statistics.
- `achievements`: catalog of achievement rules/labels (readable to authenticated users).
- `user_achievements`: user-earned achievement links with earned timestamp and uniqueness constraint.

Migration sequence: extensions/enums and shared timestamp trigger; profile creation trigger; core activity tables; challenge/quiz tables; progress/achievement tables; indexes, constraints, RLS policies and grants. Seed only achievement definitions if desired; never seed user activity or analytics.

## REST API plan

All protected endpoints require `Authorization: Bearer <Supabase access token>`. Validate inputs and outputs; return consistent `{ data }` success envelopes and safe `{ error: { code, message } }` failures.

- `GET /api/health`: process and dependency readiness without leaking secrets.
- `GET /api/auth/me`: verified identity and minimal profile.
- `POST /api/ai/explain`, `POST /api/ai/debug`: validated code/language, call AI, persist owned history, return structured result.
- `POST /api/ai/challenges/generate`: generate and persist a challenge; `GET /api/challenges`: list owned challenges; `POST /api/challenges/submit`: persist submission and return AI feedback without claiming execution.
- `POST /api/ai/quiz/generate`: generate and persist quiz/questions; `POST /api/quiz/submit`: grade stored correct answers server-side and persist attempt; `GET /api/quiz/history`: owned attempts.
- `GET /api/progress`, `GET /api/progress/analytics`: query aggregates from real records.
- `POST /api/sessions`, `GET /api/sessions`: record/list owned learning sessions.
- `GET /api/profile`, `PUT /api/profile`: read/update validated profile fields.

## Folder structure

```text
codementor-ai/
├── frontend/
│   ├── src/{app,components,features/{auth,dashboard,explainer,debugger,challenges,quiz,analytics,profile},hooks,lib,pages,services,types}/
│   ├── public/
│   ├── .env.example
│   ├── package.json
│   └── vite.config.ts
├── backend/
│   ├── src/{config,controllers,middleware,routes,services/ai,types,utils,validators}/
│   ├── .env.example
│   └── package.json
├── supabase/{migrations,seed.sql}
├── docs/{ARCHITECTURE.md,DEVELOPMENT_CHECKLIST.md}
├── .gitignore
├── package.json
└── README.md
```

## Packages

Frontend runtime: `react`, `react-dom`, `@supabase/supabase-js`, `@monaco-editor/react`, `recharts`, `lucide-react`, `react-router-dom`, `zod`.
Frontend development: `vite`, `typescript`, `@vitejs/plugin-react`, `tailwindcss`, `postcss`, `autoprefixer`, `eslint` and TypeScript ESLint plugins.

Backend runtime: `express`, `@supabase/supabase-js`, `zod`, `cors`, `helmet`, `express-rate-limit`, `dotenv`, `pino`, `pino-http`.
Backend development: `typescript`, `tsx`, `@types/node`, `@types/express`, `@types/cors`, `eslint` and TypeScript ESLint plugins.

Root tooling: npm workspaces and scripts to run/build both apps. Keep the stack to the requested technologies; use built-in fetch for provider HTTP calls unless a provider SDK is selected later.

## Accounts and credentials

Needed before live integration/deployment: Supabase project URL and publishable/anon key for frontend; Supabase URL and service role key for backend only (or preferably user-scoped JWT access for user operations); an AI provider API key and model name; frontend production URL and backend production URL for CORS and redirects; Vercel, Render, and GitHub accounts for deployment. Never commit real `.env` files. The application can be scaffolded and built without credentials, but auth, persistence, and live AI calls cannot be verified until configured.

## Initialization commands

Run from the project root in PowerShell:

```powershell
npm init -y
npm pkg set "private=true" "workspaces[0]=frontend" "workspaces[1]=backend" "scripts.dev=concurrently -k -n frontend,backend -c cyan,magenta \"npm:dev -w frontend\" \"npm:dev -w backend\"" "scripts.build=npm run build --workspaces --if-present"
npm create vite@latest frontend -- --template react-ts
mkdir backend; cd backend; npm init -y; cd ..
npm install -D concurrently
npm install -w frontend react-router-dom @supabase/supabase-js @monaco-editor/react recharts lucide-react zod
npm install -D -w frontend tailwindcss postcss autoprefixer
npm install -w backend express @supabase/supabase-js zod cors helmet express-rate-limit dotenv pino pino-http
npm install -D -w backend typescript tsx @types/node @types/express @types/cors
```

The commands initialize package manifests and install dependencies; they do not create accounts or apply a production database migration. We will execute them in Phase 2/4 in small steps and keep the app buildable.

## Phase-by-phase checklist

- [x] Phase 1: inspect workspace; record architecture, schema/API plan, dependencies, credentials, initialization commands, and implementation sequence.
- [ ] Phase 2: initialize frontend shell; responsive landing/authenticated layouts; build feature interfaces incrementally with clear loading/error/empty states.
- [ ] Phase 3: configure Supabase browser auth, migrations, ownership constraints and RLS; validate with configured project credentials.
- [ ] Phase 4: build Express API, auth/validation/security middleware, health/profile/session/progress routes and persistence.
- [ ] Phase 5: implement configurable AI provider adapter and structured explain/debug/challenge/quiz/recommendation prompts and parsing.
- [ ] Phase 6: connect pages to real API/database flows; verify auth persistence, ownership, and data refresh.
- [ ] Phase 7: add and run focused automated checks, security/RLS checklist, responsive review, and report actual results.
- [ ] Phase 8: document and perform deployment only after credentials and target accounts are configured; publish URLs only after verified deployment.
