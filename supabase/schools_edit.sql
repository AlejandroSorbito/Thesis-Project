-- Admins can edit a school
--
-- Run this once in the Supabase SQL editor, after principal_approval.sql and
-- teacher_requests.sql; running it again is safe.
--
-- Accounts and requests keep the school as a name, and principals see the
-- records of people whose school name matches theirs. Renaming a school
-- therefore updates those names in the same step, so nobody loses access.
-- The School ID cannot change: sections are linked to it.

create or replace function public.admin_update_school(
    p_school_id text, p_school_name text, p_short_code text, p_district text, p_division text)
returns integer
language plpgsql security definer
set search_path = public
as $$
declare
    old_name text;
    new_name text := btrim(p_school_name);
    moved integer := 0;
begin
    if public.get_my_role() is distinct from 'admin' then
        raise exception 'Only an admin can edit a school.' using errcode = '42501';
    end if;
    select school_name into old_name from public.schools where school_id = p_school_id for update;
    if not found then
        raise exception 'That school is no longer in the list.';
    end if;
    if coalesce(new_name, '') = '' or coalesce(btrim(p_district), '') = '' or coalesce(btrim(p_division), '') = '' then
        raise exception 'Complete all the school details.';
    end if;
    -- Names are compared without capitals elsewhere, so two schools can't differ only by those.
    if exists (select 1 from public.schools s
               where s.school_id <> p_school_id and lower(btrim(s.school_name)) = lower(new_name)) then
        raise exception 'Another school already has that name.';
    end if;
    if exists (select 1 from public.schools s
               where s.school_id <> p_school_id and s.short_code = upper(btrim(p_short_code))) then
        raise exception 'Another school already uses that code.';
    end if;

    update public.schools
    set school_name = new_name, short_code = upper(btrim(p_short_code)),
        district = btrim(p_district), division = btrim(p_division)
    where school_id = p_school_id;

    if new_name is distinct from old_name then
        update public.profiles
        set school = case when lower(btrim(school)) = lower(btrim(old_name)) then new_name else school end,
            assigned_institution = case when lower(btrim(assigned_institution)) = lower(btrim(old_name))
                                        then new_name else assigned_institution end
        where lower(btrim(school)) = lower(btrim(old_name))
           or lower(btrim(assigned_institution)) = lower(btrim(old_name));
        get diagnostics moved = row_count;
        update public.teacher_requests set school = new_name
        where lower(btrim(school)) = lower(btrim(old_name));
    end if;
    return moved;   -- accounts whose school name was updated
end;
$$;

revoke execute on function public.admin_update_school(text, text, text, text, text) from public, anon;
grant execute on function public.admin_update_school(text, text, text, text, text) to authenticated;

-- Check: returns one row.
select proname from pg_proc where proname = 'admin_update_school';
