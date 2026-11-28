# CodeMentor AI Development Checklist

Updated 28 November 2026. Items marked verified reflect a local build, static review, or a confirmation from the project owner. Supabase account isolation and live AI behavior have not been independently verified from this workspace.

## Phase 1 — Planning

- [x] Inspect the workspace and document the architecture, schema, API, dependencies, credentials, and implementation sequence.

## Phase 2 — Frontend

- [x] Build the responsive landing page and dark workspace shell.
- [x] Add Supabase sign-in, registration, recovery, and callback flows.
- [x] Add account and settings screens, profile editing, avatar upload, language choice, and daily goal.
- [x] Add Monaco-based explanation and debugging workspaces.
- [x] Add AI challenge and quiz flows, written coding exercises with an editor, dashboard, and analytics screens.
- [x] Add a visible active-learning timer to Today’s Focus; it pauses when the workspace is hidden or inactive.
- [x] Build frontend successfully with `npm.cmd run build -w frontend` after the timer and date-chip changes.
- [ ] Complete end-to-end browser review across authenticated and guest states.
- [x] Add browsable saved explanation/debug history in the interface.
- [x] Refresh the landing page and signed-in workspace with the Evergreen Studio palette: ivory surfaces, forest text, jade actions, and citrus highlights.
- [x] Prevent repeated saved coding challenges and quiz questions; refuse generation if AI repeats recent content.
- [x] Track code-practice problem IDs per user and language; offer each curated problem once, then show an exhausted state instead of recycling.

## Phase 3 — Supabase

- [x] Add the relational schema, ownership policies, indexes, and constraints in migration `202611220001_initial_schema.sql`.
- [x] Add private avatar Storage policies in `202611220002_private_avatars.sql`.
- [x] Add profile repair/upsert support in `202611220003_profile_upsert.sql`.
- [x] Add server-owned quiz question grants in `202611230001_quiz_backend_grants.sql`.
- [x] Add local-day learning-time storage and heartbeat RPC in `202611230002_learning_time_tracking.sql`.
- [x] Owner confirmed the migration scripts ran successfully in Supabase SQL Editor.
- [x] Statically reviewed table grants, owner-scoped RLS policies, quiz answer-key column grants, private avatar paths, and the learning-time RPC; no cross-user access gap was found in the migration definitions.
- [x] Owner verified cross-user database and avatar isolation with two test accounts in the app.
- [ ] Verify learning-time totals against actual active time, including tab close and local midnight.

## Phase 4 — Backend

- [x] Build the Express/TypeScript service with validation, auth checks, CORS, Helmet, rate limiting, and structured logging.
- [x] Add health, auth/me, profile, session, progress/analytics, active-time heartbeat, challenge list/submit, quiz history/submit, and code-practice routes.
- [x] Check owner-scoped question history before generating challenges and quizzes; retry repeated outputs and return a clear no-fresh-question error.
- [x] Use user-scoped Supabase clients for user-owned data; keep quiz answer-key access server-side.
- [x] Build backend successfully with `npm.cmd run build -w backend` after the latest route changes.
- [x] Add backend HTTP smoke tests for health, unauthenticated profile access, and structured 404 responses; all 3 pass locally.
- [ ] Exercise authenticated routes against the configured Supabase project and inspect actual database rows.

## Phase 5 — AI

- [x] Add provider-configurable Gemini and OpenAI-compatible request handling.
- [x] Add explanation, debugging, challenge generation/review, quiz generation, and static coding-solution review prompts with response validation.
- [x] Return explicit provider errors; do not substitute canned AI answers.
- [ ] Verify successful live responses for all AI workflows. Prior attempts returned quota, timeout, or temporary provider errors.

## Phase 6 — Full-stack integration

- [x] Connect primary explain/debug, challenge, quiz, code practice, profile/settings, progress, timer, and history flows to their service/data paths.
- [ ] Verify signup/login/logout/recovery against the active Supabase project.
- [ ] Verify saved challenge and quiz attempts, profile/avatar persistence, and dashboard refresh across reloads.
- [x] Save explain/debug results to their owner-scoped tables and reopen them from the tool history panel.

## Phase 7 — Quality

- [x] Frontend and backend TypeScript production builds pass locally.
- [x] Rebuild after the Evergreen Studio theme refresh; no oversized-chunk warning.
- [x] Backend smoke tests compile and pass locally with `npm.cmd test -w backend`.
- [x] Lazy-load landing, workspace, and auth callback routes; split the initial JavaScript bundle from ~515 kB to ~185 kB and eliminate the Vite chunk-size warning.
- [ ] Add focused automated tests for route validation, grading, ownership, and timer logic.
- [ ] Run the requested end-to-end checklist after test credentials and a quota-available AI key are configured.
- [ ] Review mobile layouts, browser console, and RLS isolation; record observed results.

## Phase 8 — Deployment

- [x] Add Render Blueprint and Vercel SPA deployment configuration plus production setup instructions to the README.

- [ ] Configure production Supabase auth URLs, backend secrets, and CORS.
- [ ] Deploy and verify the backend on Render.
- [ ] Deploy and verify the frontend on Vercel.
- [ ] Record live URLs only after successful deployment.
