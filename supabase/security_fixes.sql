-- Security fixes
--
-- Closes gaps found by supabase/inspect_schema.sql. Run this once in the
-- Supabase SQL editor; running it again is safe.
--
--   1. Users could change their own role (e.g. to admin) or school.
--   2. Anyone, even signed out, could upload or overwrite files in the unused
--      "documents" storage bucket.
--   3. Principals could read teachers from every school, not only their own.
--   4. Admins could not edit other users' profiles (the edit silently did nothing).
--   5. Teachers could not see their principal's name for the class program
--      signature line.


-- Helpers ---------------------------------------------------------------------

-- The signed-in user's school (falls back to assigned_institution, as the app does).
create or replace function public.get_my_school()
returns text
language sql stable security definer
set search_path = public
as $$
    select coalesce(nullif(btrim(school), ''), nullif(btrim(assigned_institution), ''))
    from public.profiles
    where id = auth.uid()
$$;

-- True if the signed-in user may read this teacher's records: the teacher
-- themself, an admin, or a principal of the same school.
create or replace function public.can_view_teacher(target uuid)
returns boolean
language sql stable security definer
set search_path = public
as $$
    select target = auth.uid()
        or public.get_my_role() = 'admin'
        or (
            public.get_my_role() = 'principal'
            and exists (
                select 1 from public.profiles t
                where t.id = target
                  and lower(btrim(t.school)) = lower(btrim(public.get_my_school()))
            )
        )
$$;


-- 1. Only admins change roles and schools ------------------------------------

create or replace function public.protect_profile_role_and_school()
returns trigger
language plpgsql security definer
set search_path = public
as $$
begin
    -- No signed-in user: the SQL editor, or the sign-up trigger (handle_new_user,
    -- which already refuses the admin role).
    if auth.uid() is null or public.get_my_role() = 'admin' then
        return new;
    end if;

    if tg_op = 'INSERT' then
        if new.role = 'admin' then
            raise exception 'Only an admin can create an admin profile.' using errcode = '42501';
        end if;
    elsif new.role is distinct from old.role or new.school is distinct from old.school then
        raise exception 'Only an admin can change a role or school.' using errcode = '42501';
    end if;
    return new;
end;
$$;

drop trigger if exists protect_profile_role_and_school on public.profiles;
create trigger protect_profile_role_and_school
    before insert or update on public.profiles
    for each row execute function public.protect_profile_role_and_school();


-- 2. Nobody can upload to the unused "documents" bucket -----------------------
-- (Reading stays as it was. If the bucket is empty, you can also delete it
-- from Storage in the dashboard.)

drop policy if exists "Allow Upload flreew_1" on storage.objects;  -- insert, anyone
drop policy if exists "Allow Upload flreew_2" on storage.objects;  -- update, anyone


-- 3. Principals read only their own school's teachers -------------------------
-- Same policy names as before, so these replace the old ones.

drop policy if exists "profiles_select" on public.profiles;
create policy "profiles_select"
    on public.profiles for select
    to authenticated
    using (public.can_view_teacher(id));

drop policy if exists "teaching_select" on public.teaching_loads;
create policy "teaching_select"
    on public.teaching_loads for select
    to authenticated
    using (public.can_view_teacher(teacher_id));

drop policy if exists "ancillary_select" on public.ancillary_duties;
create policy "ancillary_select"
    on public.ancillary_duties for select
    to authenticated
    using (public.can_view_teacher(teacher_id));

drop policy if exists "assessments_select" on public.burnout_assessments;
create policy "assessments_select"
    on public.burnout_assessments for select
    to authenticated
    using (public.can_view_teacher(teacher_id));


-- 4. Admins can edit any profile ---------------------------------------------

drop policy if exists "profiles: admins update" on public.profiles;
create policy "profiles: admins update"
    on public.profiles for update
    to authenticated
    using (public.get_my_role() = 'admin')
    with check (public.get_my_role() = 'admin');


-- 5. A teacher can see who their principal is ---------------------------------
-- Returns only the name, so teachers still cannot read other profiles.

create or replace function public.my_school_principal_name()
returns text
language sql stable security definer
set search_path = public
as $$
    select nullif(btrim(concat_ws(' ', p.first_name, p.last_name)), '')
    from public.profiles p
    where p.role = 'principal'
      and lower(btrim(p.school)) = lower(btrim(public.get_my_school()))
    order by p.created_at
    limit 1
$$;

grant execute on function public.my_school_principal_name() to authenticated;
