-- Nobody can look up names with person_label
--
-- teacher_requests.sql creates person_label(id), which returns a person's name
-- and teacher code. Supabase lets anyone call a new function by default, even
-- signed out, so a person's name could be looked up from their account ID.
-- Run this once in the Supabase SQL editor (after teacher_requests.sql);
-- running it again is safe.
--
-- The app never calls person_label itself. Only the request and duty functions
-- in teacher_requests.sql do, and they run as the database owner, so requests
-- and notifications keep working.

revoke execute on function public.person_label(uuid) from public, anon, authenticated;


-- Check the result (both should be false):
-- select has_function_privilege('anon', 'public.person_label(uuid)', 'execute') as signed_out,
--        has_function_privilege('authenticated', 'public.person_label(uuid)', 'execute') as signed_in;
