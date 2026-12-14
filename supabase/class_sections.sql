-- Class sections
--
-- The grade sections of each school (e.g. Grade 2 - Rizal), per school year.
-- Admins manage the sections of any school on the admin dashboard; a principal
-- manages the sections of their own school on the principal dashboard.
-- Run this once in the Supabase SQL editor (after schools.sql); running it
-- again is safe.

create table if not exists public.class_sections (
    id uuid primary key default gen_random_uuid(),
    school_id text not null references public.schools (school_id) on delete cascade,
    school_year text not null check (school_year ~ '^\d{4}-\d{4}$'),
    grade_level smallint not null check (grade_level between 1 and 6),
    section_name text not null check (btrim(section_name) <> '' and char_length(section_name) <= 60),
    created_by uuid default auth.uid() references public.profiles (id) on delete set null,
    created_at timestamptz not null default now()
);

-- No two sections with the same name in the same grade, school and year.
create unique index if not exists class_sections_unique_name
    on public.class_sections (school_id, school_year, grade_level, lower(btrim(section_name)));

create index if not exists class_sections_school_idx
    on public.class_sections (school_id, school_year);

alter table public.class_sections enable row level security;

-- True for an admin, or for the principal of the given school.
create or replace function public.can_manage_school_sections(p_school_id text)
returns boolean
language sql stable security definer
set search_path = public
as $$
    select public.get_my_role() = 'admin'
        or (
            public.get_my_role() = 'principal'
            and exists (
                select 1 from public.schools s
                where s.school_id = p_school_id
                  and lower(btrim(s.school_name)) = lower(btrim(public.get_my_school()))
            )
        )
$$;

-- Section names are not personal data, so any signed-in user can read them.
drop policy if exists "sections: signed-in users read" on public.class_sections;
create policy "sections: signed-in users read"
    on public.class_sections for select
    to authenticated
    using (true);

drop policy if exists "sections: admin or own principal add" on public.class_sections;
create policy "sections: admin or own principal add"
    on public.class_sections for insert
    to authenticated
    with check (public.can_manage_school_sections(school_id));

drop policy if exists "sections: admin or own principal rename" on public.class_sections;
create policy "sections: admin or own principal rename"
    on public.class_sections for update
    to authenticated
    using (public.can_manage_school_sections(school_id))
    with check (public.can_manage_school_sections(school_id));

drop policy if exists "sections: admin or own principal remove" on public.class_sections;
create policy "sections: admin or own principal remove"
    on public.class_sections for delete
    to authenticated
    using (public.can_manage_school_sections(school_id));
