-- Automatic teacher codes
--
-- Every teacher gets a code like TCH-0001, TCH-0002, ... numbered in sign-up
-- order across all schools. The code is set by the database, so nobody types it
-- or picks it. Run this once in the Supabase SQL editor; running it again is safe.
--
--   * New teacher accounts get the next code when the profile is created.
--   * A principal who is changed to a teacher gets one at that point.
--   * Existing teachers with no code, or with a code in an older format
--     (e.g. TCH2026-123), get a new code in the order they signed up.
--   * Teachers and principals cannot change their own code; admins can.
--   * Principals do not get teacher codes.


create sequence if not exists public.teacher_code_seq;

-- Start after the highest code already handed out, so codes are never reused.
select setval(
    'public.teacher_code_seq',
    greatest(
        coalesce((
            select max(substring(teacher_code from '^TCH-(\d+)$')::int)
            from public.profiles
            where teacher_code ~ '^TCH-\d+$'
        ), 0),
        (select last_value from public.teacher_code_seq where is_called),
        0
    ) + 1,
    false
);

create or replace function public.next_teacher_code()
returns text
language sql volatile security definer
set search_path = public
as $$
    select 'TCH-' || lpad(nextval('public.teacher_code_seq')::text, 4, '0')
$$;

revoke execute on function public.next_teacher_code() from public, anon, authenticated;


create or replace function public.assign_teacher_code()
returns trigger
language plpgsql security definer
set search_path = public
as $$
begin
    -- Users cannot edit their own code (admins and the SQL editor can).
    if tg_op = 'UPDATE'
       and auth.uid() is not null
       and public.get_my_role() is distinct from 'admin'
       and old.teacher_code ~ '^TCH-\d+$' then
        new.teacher_code := old.teacher_code;
    end if;

    if new.role = 'teacher'
       and (new.teacher_code is null or new.teacher_code !~ '^TCH-\d+$') then
        new.teacher_code := public.next_teacher_code();
    end if;
    return new;
end;
$$;

drop trigger if exists assign_teacher_code on public.profiles;
create trigger assign_teacher_code
    before insert or update on public.profiles
    for each row execute function public.assign_teacher_code();


-- Existing teachers, oldest account first.
do $$
declare
    r record;
begin
    for r in
        select id from public.profiles
        where role = 'teacher'
          and (teacher_code is null or teacher_code !~ '^TCH-\d+$')
        order by created_at, id
    loop
        update public.profiles
        set teacher_code = public.next_teacher_code()
        where id = r.id;
    end loop;
end;
$$;

-- No two people can share a code.
create unique index if not exists profiles_teacher_code_key
    on public.profiles (teacher_code)
    where teacher_code is not null and teacher_code <> '';


-- Check the result:
-- select teacher_code, first_name, last_name, school, created_at
-- from public.profiles where role = 'teacher' order by teacher_code;
