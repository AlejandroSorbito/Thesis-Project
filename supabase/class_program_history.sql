-- Class program history
--
-- Before a teacher's class program is replaced (new upload or restore), the
-- app saves the current version here. Run this once in the Supabase SQL editor.
--
-- Privacy: a teacher can only read their own history. There is deliberately no
-- policy for principals or admins; a teacher shares an old version by printing it.

create table if not exists public.class_program_history (
    id uuid primary key default gen_random_uuid(),
    teacher_id uuid not null references auth.users (id) on delete cascade,
    school_year text not null,
    class_program jsonb,                          -- profiles.class_program at the time
    teaching_loads jsonb not null default '[]',   -- teaching_loads rows as they were
    ancillary_duties jsonb not null default '[]', -- ancillary_duties rows as they were
    source_file_path text,                        -- esf7-files path of the uploaded file (spreadsheet or photo)
    reason text not null default 'replaced' check (reason in ('replaced', 'restore')),
    saved_at timestamptz not null default now()
);

create index if not exists class_program_history_teacher_idx
    on public.class_program_history (teacher_id, saved_at desc);

alter table public.class_program_history enable row level security;

drop policy if exists "own history: read" on public.class_program_history;
create policy "own history: read"
    on public.class_program_history for select
    to authenticated
    using (auth.uid() = teacher_id);

drop policy if exists "own history: insert" on public.class_program_history;
create policy "own history: insert"
    on public.class_program_history for insert
    to authenticated
    with check (auth.uid() = teacher_id);

-- No update or delete policies: saved versions cannot be edited or removed
-- from the app.


-- Storage: let a teacher list and download the files they uploaded in their own
-- esf7-files/<their user id>/ folder (used by the Download links).
drop policy if exists "esf7 files: read own folder" on storage.objects;
create policy "esf7 files: read own folder"
    on storage.objects for select
    to authenticated
    using (
        bucket_id = 'esf7-files'
        and (storage.foldername(name))[1] = auth.uid()::text
    );

-- Check the bucket's other policies. If any SELECT policy lets principals or
-- admins read every teacher's files, the archived uploads are visible to
-- them too; narrow that policy to keep history private.
--
-- select policyname, cmd, roles, qual
-- from pg_policies
-- where schemaname = 'storage' and tablename = 'objects';
