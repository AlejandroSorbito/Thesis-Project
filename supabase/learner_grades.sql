-- Learner grades (Learner Assessment & Grades Storage on the teacher dashboard)
--
-- A teacher uploads their class list with quarterly grades; the app works out
-- each learner's General Average and saves the list here when the teacher
-- presses Save Records. Run this once in the Supabase SQL editor; running it
-- again is safe.
--
-- Privacy: learners are minors (Data Privacy Act of 2012), so only the teacher
-- who saved the grades can read, change or delete them. There is deliberately
-- no policy for principals or admins.

create table if not exists public.learner_grades (
    id uuid primary key default gen_random_uuid(),
    teacher_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
    school_year text not null check (school_year ~ '^\d{4}-\d{4}$'),
    grading_period text not null check (grading_period in ('Q1', 'Q2', 'Q3', 'Q4')),
    section text,
    row_order integer not null default 0,
    lrn text check (lrn is null or char_length(lrn) <= 20),
    learner_name text not null check (btrim(learner_name) <> '' and char_length(learner_name) <= 120),
    sex text check (sex is null or sex in ('M', 'F')),
    grades jsonb not null default '{}'::jsonb,   -- {"Filipino": 88, "English": 90, ...}
    general_average numeric(5, 2),               -- unrounded; shown as a whole number
    source_file text,
    saved_at timestamptz not null default now()
);

create index if not exists learner_grades_teacher_period_idx
    on public.learner_grades (teacher_id, school_year, grading_period, row_order);

alter table public.learner_grades enable row level security;

drop policy if exists "grades: own read" on public.learner_grades;
create policy "grades: own read"
    on public.learner_grades for select
    to authenticated
    using (teacher_id = auth.uid());

drop policy if exists "grades: own insert" on public.learner_grades;
create policy "grades: own insert"
    on public.learner_grades for insert
    to authenticated
    with check (teacher_id = auth.uid());

drop policy if exists "grades: own update" on public.learner_grades;
create policy "grades: own update"
    on public.learner_grades for update
    to authenticated
    using (teacher_id = auth.uid())
    with check (teacher_id = auth.uid());

drop policy if exists "grades: own delete" on public.learner_grades;
create policy "grades: own delete"
    on public.learner_grades for delete
    to authenticated
    using (teacher_id = auth.uid());
