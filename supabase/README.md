# Supabase database setup

Migrations 001 and 002 were applied already. Apply migration 003 to repair any account without a profile row and enable verified profile upserts.

1. Open Supabase Dashboard → **SQL Editor** → **New query**.
2. Open `supabase/migrations/202611220003_profile_upsert.sql` in VS Code. Copy only its SQL code and paste it into the query.
3. Click **Run** and confirm success.
4. Return to the app, refresh, open **Settings**, and choose the profile photo again if it is missing. Click **Save changes** and confirm the success message.
5. Refresh once more. The avatar should load from the private `avatars` bucket using the saved path. Profile failures now display an explicit message.

This migration backfills profiles for existing auth users and permits insert only when `profiles.id` matches the currently authenticated user. It does not make avatar storage public.
