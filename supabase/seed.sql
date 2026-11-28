-- Optional achievement catalog. These are definitions only, not user activity or progress.
insert into public.achievements (code, title, description, rule) values
  ('first_session', 'First steps', 'Complete your first learning session.', '{"type":"sessions","count":1}'),
  ('five_sessions', 'Finding your rhythm', 'Complete five learning sessions.', '{"type":"sessions","count":5}'),
  ('first_problem', 'Problem solver', 'Solve your first coding challenge.', '{"type":"solved_problems","count":1}'),
  ('quiz_streak', 'Knowledge check', 'Complete three quizzes.', '{"type":"quizzes","count":3}')
on conflict (code) do nothing;
