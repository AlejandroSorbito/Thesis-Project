-- Assessment switch per trimester, and saved pulse check-ins
--
-- Run this once in the Supabase SQL editor, after school_terms.sql; running it
-- again is safe.
--
--   1. Admins open or close the MBI-ES assessment for each trimester. A
--      trimester nobody has switched is open, so nothing changes until an
--      admin closes one. The database refuses submissions while it is closed.
--   2. Each assessment records the school year and trimester it was taken in.
--   3. The teacher's pulse check-in is saved (before this, the dashboard said
--      "recorded" but kept nothing). Only the teacher can read their own.


-- 1. The switch ----------------------------------------------------------------
-- Kept apart from school_terms because saving the dates replaces those rows.

create table if not exists public.assessment_terms (
    school_year text not null check (school_year ~ '^\d{4}-\d{4}$'),
    term smallint not null check (term between 1 and 3),
    is_open boolean not null default true,
    updated_by uuid default auth.uid() references public.profiles (id) on delete set null,
    updated_at timestamptz not null default now(),
    primary key (school_year, term)
);

alter table public.assessment_terms enable row level security;

drop policy if exists "assessment terms: signed-in users read" on public.assessment_terms;
create policy "assessment terms: signed-in users read"
    on public.assessment_terms for select
    to authenticated
    using (true);

-- Written only by admin_set_assessment_open below.
create or replace function public.admin_set_assessment_open(p_school_year text, p_term smallint, p_open boolean)
returns void
language plpgsql security definer
set search_path = public
as $$
begin
    if public.get_my_role() is distinct from 'admin' then
        raise exception 'Only an admin can open or close the assessment.' using errcode = '42501';
    end if;
    if p_open is null then
        raise exception 'Choose open or closed.';
    end if;
    if not exists (select 1 from public.school_terms where school_year = p_school_year and term = p_term) then
        raise exception 'Save the dates of Trimester %, SY % first.', p_term, p_school_year;
    end if;
    insert into public.assessment_terms (school_year, term, is_open, updated_by)
    values (p_school_year, p_term, p_open, auth.uid())
    on conflict (school_year, term) do update
        set is_open = excluded.is_open, updated_by = excluded.updated_by, updated_at = now();
end;
$$;

revoke execute on function public.admin_set_assessment_open(text, smallint, boolean) from public, anon;
grant execute on function public.admin_set_assessment_open(text, smallint, boolean) to authenticated;

create or replace function public.assessment_is_open(p_school_year text, p_term smallint)
returns boolean
language sql stable security definer
set search_path = public
as $$
    select coalesce((select is_open from public.assessment_terms
                     where school_year = p_school_year and term = p_term), true)
$$;

revoke execute on function public.assessment_is_open(text, smallint) from public, anon, authenticated;


-- 2. Assessments carry their trimester --------------------------------------------

alter table public.burnout_assessments add column if not exists school_year text;
alter table public.burnout_assessments add column if not exists term smallint;

-- The trimester is the one in progress, or during a break the next one (as for
-- class programs). It is always set here, never taken from the browser.
create or replace function public.stamp_assessment_term()
returns trigger
language plpgsql security definer
set search_path = public
as $$
declare
    t public.school_terms;
begin
    if auth.uid() is null then
        return new;
    end if;
    t := public.term_for_day(public.manila_today());
    new.school_year := t.school_year;
    new.term := t.term;
    if t.term is not null and not public.assessment_is_open(t.school_year, t.term) then
        raise exception 'The assessment is closed for Trimester %, SY %.', t.term, t.school_year using errcode = '42501';
    end if;
    return new;
end;
$$;

drop trigger if exists stamp_assessment_term on public.burnout_assessments;
create trigger stamp_assessment_term
    before insert on public.burnout_assessments
    for each row execute function public.stamp_assessment_term();

-- Assessments taken before the dates were saved get their trimester once the
-- dates cover the day they were taken.
create or replace function public.label_older_assessments()
returns trigger
language plpgsql security definer
set search_path = public
as $$
begin
    update public.burnout_assessments b
    set school_year = t.school_year, term = t.term
    from public.school_terms t
    where b.term is null
      and (b.created_at at time zone 'Asia/Manila')::date between t.starts_on and t.ends_on;
    return null;
end;
$$;

drop trigger if exists label_older_assessments on public.school_terms;
create trigger label_older_assessments
    after insert or update on public.school_terms
    for each statement execute function public.label_older_assessments();

update public.burnout_assessments b
set school_year = t.school_year, term = t.term
from public.school_terms t
where b.term is null
  and (b.created_at at time zone 'Asia/Manila')::date between t.starts_on and t.ends_on;

-- What the assessment page and the dashboard show.
create or replace function public.my_assessment_status()
returns json
language plpgsql stable security definer
set search_path = public
as $$
declare
    t public.school_terms := public.term_for_day(public.manila_today());
begin
    if auth.uid() is null then
        raise exception 'Not signed in.' using errcode = '42501';
    end if;
    if t.term is null then
        return json_build_object('term', null, 'open', true);
    end if;
    return json_build_object(
        'school_year', t.school_year,
        'term', t.term,
        'starts_on', t.starts_on,
        'ends_on', t.ends_on,
        'open', public.assessment_is_open(t.school_year, t.term),
        'taken_at', (select max(created_at) from public.burnout_assessments
                     where teacher_id = auth.uid() and school_year = t.school_year and term = t.term)
    );
end;
$$;

revoke execute on function public.my_assessment_status() from public, anon;
grant execute on function public.my_assessment_status() to authenticated;


-- 3. Pulse check-ins ---------------------------------------------------------------
-- One answer per teacher per day; answering again that day replaces it.

create table if not exists public.pulse_checkins (
    teacher_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
    checked_on date not null default public.manila_today(),
    feeling smallint not null check (feeling between 1 and 5),   -- 1 Exhausted ... 5 Great
    updated_at timestamptz not null default now(),
    primary key (teacher_id, checked_on)
);

alter table public.pulse_checkins enable row level security;

drop policy if exists "pulse: own read" on public.pulse_checkins;
create policy "pulse: own read"
    on public.pulse_checkins for select
    to authenticated
    using (teacher_id = auth.uid());

create or replace function public.save_pulse_checkin(p_feeling smallint)
returns void
language plpgsql security definer
set search_path = public
as $$
begin
    if auth.uid() is null then
        raise exception 'Not signed in.' using errcode = '42501';
    end if;
    insert into public.pulse_checkins (teacher_id, checked_on, feeling)
    values (auth.uid(), public.manila_today(), p_feeling)
    on conflict (teacher_id, checked_on) do update set feeling = excluded.feeling, updated_at = now();
end;
$$;

revoke execute on function public.save_pulse_checkin(smallint) from public, anon;
grant execute on function public.save_pulse_checkin(smallint) to authenticated;


-- Check: both new tables and both new columns are listed (4 rows).
select table_name, column_name from information_schema.columns
where table_schema = 'public'
  and ((table_name = 'burnout_assessments' and column_name in ('school_year', 'term'))
    or (table_name = 'assessment_terms' and column_name = 'is_open')
    or (table_name = 'pulse_checkins' and column_name = 'feeling'))
order by 1, 2;
