-- Repair profile rows for accounts created before the profile trigger was installed,
-- and let signed-in users create only their own profile row when needed.
insert into public.profiles (id, display_name)
select id, coalesce(nullif(left(raw_user_meta_data ->> 'display_name', 80), ''), 'Learner')
from auth.users
on conflict (id) do nothing;

drop policy if exists "profiles_insert_own" on public.profiles;
create policy "profiles_insert_own" on public.profiles
for insert to authenticated
with check (id = (select auth.uid()));

grant insert on public.profiles to authenticated;
