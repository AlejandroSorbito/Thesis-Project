-- Activity history
--
-- Each user's own actions (class program uploads, assessments, profile and
-- password changes, admin account and school changes), shown on
-- kandili/general/history.html. Run this once in the Supabase SQL editor.
--
-- Privacy: everyone reads only their own entries, principals and admins
-- included. Entries cannot be edited or deleted from the app.

create table if not exists public.activity_log (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
    action text not null,      -- e.g. 'class_program.upload'; titles live in static/js/activityLog.js
    detail text,               -- short context, e.g. 'SY 2026-2027 · program.xlsx'
    created_at timestamptz not null default now()
);

create index if not exists activity_log_user_idx
    on public.activity_log (user_id, created_at desc);

alter table public.activity_log enable row level security;

drop policy if exists "own activity: read" on public.activity_log;
create policy "own activity: read"
    on public.activity_log for select
    to authenticated
    using (auth.uid() = user_id);

drop policy if exists "own activity: insert" on public.activity_log;
create policy "own activity: insert"
    on public.activity_log for insert
    to authenticated
    with check (auth.uid() = user_id);

-- No update or delete policies.


-- One-time backfill: assessments submitted before this table existed.
insert into public.activity_log (user_id, action, detail, created_at)
select b.teacher_id, 'assessment.submit', 'MBI-ES well-being check-in', b.created_at
from public.burnout_assessments b
where b.teacher_id is not null
  and not exists (
      select 1 from public.activity_log a
      where a.user_id = b.teacher_id
        and a.action = 'assessment.submit'
        and a.created_at = b.created_at
  );
