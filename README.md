# CodeMentor AI

Your Personal AI-Powered Coding Mentor.

A TypeScript monorepo for an AI-assisted programming learning platform.

## Current implementation status

- Responsive landing/auth pages and the dark workspace are implemented, including account/settings, dashboard, explanation/debug, challenge, quiz, practice, and analytics screens.
- Express exposes authenticated, validated routes for profile, sessions, progress/analytics, active learning-time heartbeats, AI explain/debug, challenges, quizzes, and code practice.
- Supabase migrations cover the relational schema, RLS, private avatars, profile upserts, server-side quiz question access, and daily learning-time tracking. The owner has confirmed applying these migrations in SQL Editor.
- Gemini and OpenAI-compatible provider adapters are implemented. AI responses are not replaced with canned samples; live Gemini requests previously encountered quota and availability errors.
- The project includes Render and Vercel deployment configuration. Backend smoke tests pass and the owner has confirmed the two-account RLS checks. Live end-to-end verification and production deployment remain outstanding.

See [architecture](docs/ARCHITECTURE.md) and [development checklist](docs/DEVELOPMENT_CHECKLIST.md).

## Prerequisites and development

Node.js 22+ and npm. From PowerShell at the repository root:

```powershell
npm.cmd install
npm.cmd run dev
```

Frontend: `http://localhost:5173`  
Backend health: `http://localhost:4000/api/health`

Copy the frontend and backend example environment files to local `.env` files when configuring integrations. Frontend variables may contain the Supabase publishable/anon key only. Never expose the service-role or AI key to Vite. Keep local `.env` files out of version control.

## Verified

`npm.cmd run build` — passed locally for frontend and backend.

`npm.cmd test -w backend` — 3 backend HTTP smoke tests passed locally.

## Deployment

The repository is configured for a root-level Vercel project (`vercel.json`) and a Render web service (`render.yaml`). Deploy after the Supabase project and provider credentials are ready.

### 1. Confirm the GitHub repository

The source is published on [GitHub](https://github.com/arkajyoti1452/CodeMentor-AI) on the `main` branch. Connect this repository to Render and Vercel in the steps below. Local environment files are excluded by `.gitignore`; never commit `backend/.env` or `frontend/.env.local`.

### 2. Deploy the backend to Render

1. In Render, create a **Blueprint** from the GitHub repository and use the repository-root `render.yaml`.
2. Supply these values when Render prompts for them: `FRONTEND_URL` (the eventual Vercel domain), `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `AI_API_KEY`, and `AI_MODEL`.
3. Keep the service-role key and AI key in Render backend environment variables only. Never add them to Vercel or any `VITE_` variable.
4. Wait for deployment to succeed, then open `https://<render-service>.onrender.com/api/health`. Confirm it returns `status: "ok"`.

### 3. Deploy the frontend to Vercel

1. Import the same GitHub repository into Vercel. Keep the project root at the repository root so the root `vercel.json` settings apply.
2. Add these production environment variables in Vercel:
   - `VITE_SUPABASE_URL` — Supabase project URL.
   - `VITE_SUPABASE_ANON_KEY` — Supabase publishable/anon key only.
   - `VITE_API_BASE_URL` — the Render service URL, without a trailing slash.
   - `VITE_AUTH_REDIRECT_URL` — `https://<your-vercel-domain>/auth/callback`.
3. Deploy and open the Vercel URL. Check that direct navigation to `/app` returns the app shell.

### 4. Connect Supabase Auth and backend CORS

1. In Supabase **Authentication → URL Configuration**, set the Site URL to the Vercel production URL.
2. Add the exact Vercel callback URL ending in `/auth/callback` to the allowed redirect URLs.
3. In Render, set `FRONTEND_URL` to the exact Vercel origin (scheme and host, no path), then redeploy the backend.
4. Trigger a Vercel redeploy after changing any `VITE_` variables; Vite embeds those at build time.

### 5. Verify the production deployment

Test signup, login, password recovery, explain/debug AI, challenge and quiz generation/submission, code practice, profile/avatar persistence, and progress refresh. Check the Render health endpoint and browser console. Record deployment URLs only after these checks pass.

Render's Blueprint uses the standard Node web-service build/start commands and `/api/health` health check. Vercel rewrites application routes to `index.html` for React Router. See [Render Blueprint configuration](https://render.com/docs/blueprint-spec) and [Vercel `vercel.json` rewrites](https://vercel.com/docs/project-configuration/vercel-json).

## Gemini setup

The backend supports Gemini's native `generateContent` REST API and an OpenAI-compatible provider mode. For the current Gemini configuration:

- `AI_PROVIDER=gemini`
- `AI_MODEL` should match a Gemini model enabled for your API key in Google AI Studio.
- `AI_API_URL=https://generativelanguage.googleapis.com/v1beta`
- `AI_TIMEOUT_MS=120000` (optional; explain/debug default to 120 seconds, while challenge/quiz generation gets a longer timeout)
- `AI_API_KEY` is a Google AI Studio Gemini API key, stored only in `backend/.env`

The Gemini request uses the `x-goog-api-key` header and requests JSON output. See [Google's Gemini API REST reference](https://ai.google.dev/api/generate-content).

After changing `backend/.env`, restart the backend. Do not paste API keys into chat, screenshots, frontend variables, or committed files.

