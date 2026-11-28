-- Grant only the quiz operations needed by the trusted backend client.
-- The service_role key must remain in backend/.env and must never reach the browser.
grant usage on schema public to service_role;
grant select, insert, update, delete on table public.quizzes to service_role;
grant select, insert, update, delete on table public.quiz_questions to service_role;
grant select, insert, update, delete on table public.quiz_attempts to service_role;
