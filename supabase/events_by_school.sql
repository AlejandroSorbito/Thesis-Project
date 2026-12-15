-- Schoolwide calendar events stay in their school
--
-- Run this once in the Supabase SQL editor, after principal_approval.sql and
-- schools_edit.sql; running it again is safe.
--
-- Before this, everyone saw every school's schoolwide events (even without
-- signing in), and any principal could change or delete them. From now on:
--
--   * a principal's schoolwide event is for that principal's school: only
--     people at that school see it, and only its principal or an admin can
--     change it;
--   * an admin's schoolwide event has no school and is shown to every school;
--     only admins can change it;
--   * personal events are still seen and changed only by their owner.


-- 1. The school an event belongs to --------------------------------------------
-- Empty means every school. Set by the database, never by the website.

alter table public.events add column if not exists school text;

create or replace function public.stamp_event_school()
returns trigger
language plpgsql security definer
set search_path = public
as $$
begin
    -- The SQL editor, and the school rename below, set the school themselves.
    if auth.uid() is null or pg_trigger_depth() > 1 then
        return new;
    end if;
    if tg_op = 'UPDATE' then
        new.created_by := old.created_by;
    end if;

    if new.event_type = 'personal' then
        new.school := null;
    elsif tg_op = 'UPDATE' and old.event_type = 'schoolwide' then
        new.school := old.school;   -- an admin correcting it doesn't move it
    elsif public.get_my_role() = 'admin' then
        new.school := null;
    else
        new.school := nullif(btrim(public.get_my_school()), '');
        if new.school is null then
            raise exception 'Your account has no school yet, so you can only add personal events. Ask the admin to set your school.';
        end if;
    end if;
    return new;
end;
$$;

drop trigger if exists stamp_event_school on public.events;
create trigger stamp_event_school
    before insert or update on public.events
    for each row execute function public.stamp_event_school();

-- Existing events go to the school of the person who made them; an admin's stay
-- with every school.
update public.events e
set school = coalesce(nullif(btrim(p.school), ''), nullif(btrim(p.assigned_institution), ''))
from public.profiles p
where p.id = e.created_by
  and p.role <> 'admin'
  and e.event_type = 'schoolwide'
  and e.school is null;

-- Renaming a school carries its events along.
create or replace function public.rename_event_school()
returns trigger
language plpgsql security definer
set search_path = public
as $$
begin
    update public.events set school = new.school_name
    where lower(btrim(school)) = lower(btrim(old.school_name));
    return new;
end;
$$;

drop trigger if exists rename_event_school on public.schools;
create trigger rename_event_school
    after update of school_name on public.schools
    for each row when (old.school_name is distinct from new.school_name)
    execute function public.rename_event_school();


-- 2. Who sees and changes events -----------------------------------------------

drop policy if exists "events_select" on public.events;
create policy "events_select"
    on public.events for select
    to authenticated
    using (
        created_by = auth.uid()
        or (event_type = 'schoolwide' and (
            school is null
            or (select public.get_my_role()) = 'admin'
            or ((select public.get_my_role()) <> 'unapproved_principal'
                and lower(btrim(school)) = (select lower(btrim(public.get_my_school()))))
        ))
    );

drop policy if exists "events_insert" on public.events;
create policy "events_insert"
    on public.events for insert
    to authenticated
    with check (
        created_by = auth.uid()
        and (event_type = 'personal' or (select public.get_my_role()) in ('principal', 'admin'))
    );

drop policy if exists "events_update" on public.events;
create policy "events_update"
    on public.events for update
    to authenticated
    using (
        (created_by = auth.uid() and (event_type = 'personal' or (select public.get_my_role()) in ('principal', 'admin')))
        or (event_type = 'schoolwide' and (
            (select public.get_my_role()) = 'admin'
            or ((select public.get_my_role()) = 'principal'
                and lower(btrim(school)) = (select lower(btrim(public.get_my_school()))))
        ))
    );

drop policy if exists "events_delete" on public.events;
create policy "events_delete"
    on public.events for delete
    to authenticated
    using (
        (created_by = auth.uid() and (event_type = 'personal' or (select public.get_my_role()) in ('principal', 'admin')))
        or (event_type = 'schoolwide' and (
            (select public.get_my_role()) = 'admin'
            or ((select public.get_my_role()) = 'principal'
                and lower(btrim(school)) = (select lower(btrim(public.get_my_school()))))
        ))
    );


-- Check: exactly four policies (events_delete, events_insert, events_select,
-- events_update), all for {authenticated}.
select policyname, roles from pg_policies
where schemaname = 'public' and tablename = 'events'
order by policyname;
