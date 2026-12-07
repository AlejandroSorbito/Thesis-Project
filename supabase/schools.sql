-- School registry
--
-- The schools admins manage on the admin dashboard, and the list people pick
-- from when they register. Run this once in the Supabase SQL editor.
--
-- Anyone can read the list (the registration page is used before signing in).
-- Only admins can add or remove schools. Teachers and principals keep the
-- school name on their profile (profiles.school), so removing a school here
-- does not change existing accounts.

create table if not exists public.schools (
    school_id text primary key check (school_id ~ '^\d{6}$'),        -- official DepEd School ID
    school_name text not null unique check (btrim(school_name) <> ''),
    short_code text not null unique check (short_code ~ '^[A-Z0-9]{2,12}$'),
    district text not null,
    division text not null,
    created_at timestamptz not null default now()
);

alter table public.schools enable row level security;

drop policy if exists "schools: anyone can read" on public.schools;
create policy "schools: anyone can read"
    on public.schools for select
    to anon, authenticated
    using (true);

drop policy if exists "schools: admins add" on public.schools;
create policy "schools: admins add"
    on public.schools for insert
    to authenticated
    with check (exists (
        select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin'
    ));

drop policy if exists "schools: admins remove" on public.schools;
create policy "schools: admins remove"
    on public.schools for delete
    to authenticated
    using (exists (
        select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin'
    ));

-- No update policy: to correct a school, remove it and add it again.


-- The three schools the system started with.
insert into public.schools (school_id, school_name, short_code, district, division) values
    ('115204', 'Raul O.V. Causing Memorial School', 'ROVCMS', 'District II', 'Division of Iloilo Province'),
    ('115208', 'Lopez Jaena Elementary School', 'LJES', 'District I', 'Division of Iloilo Province'),
    ('115215', 'San Miguel Elementary School', 'SMES', 'District III', 'Division of Iloilo Province')
on conflict do nothing;
