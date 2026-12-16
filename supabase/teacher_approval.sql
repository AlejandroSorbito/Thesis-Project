-- New teacher accounts need approval
--
-- Anyone could sign up as a teacher at any school. They could then message its
-- staff, and were counted in its totals and burnout results. Now a new teacher
-- account waits until the school's principal, or an admin, approves it.
--
-- Run this once in the Supabase SQL editor, after all the other files in this
-- folder; running it again is safe. If you ever re-run security_fixes.sql,
-- teacher_requests.sql, message_contacts.sql, principal_approval.sql,
-- events_by_school.sql or anonymous_burnout.sql, run this file again afterwards,
-- because it replaces functions and rules from them.
--
--   * New teacher accounts start as "pending". Until approved they see only
--     their own profile, and can't send messages, file requests or take the
--     assessment. They appear in no list or total.
--   * The school's approved principal is notified of each sign-up. If the
--     school has none, the admins are.
--   * A principal approves or declines new accounts. Only an admin can remove an
--     approved teacher: if a principal could, the burnout report that disappeared
--     would show whose it was.
--   * Teachers who already have an account stay approved.


-- 1. An account belongs to the school in "school" -------------------------------
-- Some older teacher accounts have only assigned_institution, which they can
-- edit themselves, so it can't decide which school's records they reach. Copy it
-- to school, which only admins can change.
update public.profiles
set school = btrim(assigned_institution)
where role = 'teacher'
  and nullif(btrim(school), '') is null
  and nullif(btrim(assigned_institution), '') is not null;

create or replace function public.get_my_school()
returns text
language sql stable security definer
set search_path = public
as $$
    select nullif(btrim(school), '')
    from public.profiles
    where id = auth.uid()
$$;


-- 2. An unapproved account has no role ------------------------------------------
-- Every access rule asks get_my_role(), so they all refuse it.
create or replace function public.get_my_role()
returns text
language plpgsql security definer
set search_path = public
as $$
declare
    user_role text;
begin
    select case when p.role::text is distinct from 'admin' and p.account_status <> 'active'
                then 'unapproved_' || coalesce(p.role::text, 'teacher')
                else p.role::text end
    into user_role
    from public.profiles p
    where p.id = auth.uid();

    return coalesce(user_role, 'teacher');
end;
$$;


-- 3. Sign-ups start as pending, and nobody approves themselves ------------------
-- The trigger itself is in principal_approval.sql.
create or replace function public.guard_principal_account()
returns trigger
language plpgsql security definer
set search_path = public
as $$
declare
    new_school text := coalesce(nullif(btrim(new.school), ''), nullif(btrim(new.assigned_institution), ''));
    old_school text;
    by_admin boolean := auth.uid() is not null and public.get_my_role() = 'admin';
    by_user boolean := auth.uid() is not null and not by_admin;
begin
    if tg_op = 'INSERT' then
        if new.role::text is distinct from 'admin' then
            new.school := new_school;
        end if;
        if not by_admin then
            new.account_status := case when new.role::text = 'admin' then 'active' else 'pending' end;
            new.account_status_note := null;
            new.account_decided_by := null;
            new.account_decided_at := null;
        end if;
    else
        old_school := coalesce(nullif(btrim(old.school), ''), nullif(btrim(old.assigned_institution), ''));

        if by_user and (new.account_status, new.account_status_note, new.account_decided_by, new.account_decided_at)
            is distinct from (old.account_status, old.account_status_note, old.account_decided_by, old.account_decided_at)
           -- A principal decides the new teachers of their own school (decide_teacher_account).
           and not (old.role::text = 'teacher'
                    and old.account_status in ('pending', 'declined')
                    and new.id <> auth.uid()
                    and public.get_my_role() = 'principal'
                    and coalesce(lower(btrim(old.school)) = lower(public.get_my_school()), false)) then
            raise exception 'Only an admin can approve an account.' using errcode = '42501';
        end if;
        if by_user and new.role = 'principal' and new_school is distinct from old_school then
            raise exception 'Only an admin can change a principal''s school.' using errcode = '42501';
        end if;
        -- An admin who turns a principal account into a teacher's has checked it.
        if new.role <> 'principal' and old.role = 'principal' then
            new.account_status := 'active';
            new.account_status_note := null;
        end if;
    end if;

    -- One approved principal per school.
    if new.role = 'principal' and new.account_status = 'active' and new_school is not null
       and (tg_op = 'INSERT'
            or old.role <> 'principal'
            or old.account_status <> 'active'
            or lower(new_school) is distinct from lower(old_school)) then
        perform pg_advisory_xact_lock(hashtext('principal:' || lower(new_school)));
        if exists (select 1 from public.approved_principals_of(new_school) other where other <> new.id) then
            raise exception '% already has an approved principal. Replace them in Principal Accounts on the admin dashboard.', new_school;
        end if;
    end if;
    return new;
end;
$$;

-- Tell the school's principal about each teacher sign-up, or the admins if the
-- school has no approved principal.
create or replace function public.notify_of_teacher_signup()
returns trigger
language plpgsql security definer
set search_path = public
as $$
declare
    who text := coalesce(nullif(btrim(concat_ws(' ', new.first_name, new.last_name)), ''), 'Someone');
    told integer;
begin
    insert into public.notifications (user_id, title, message, type)
    select principal,
           'New teacher account waiting for approval',
           format('%s signed up as a teacher at your school. Review the account under New Teacher Accounts on your dashboard.', who),
           'info'
    from public.approved_principals_of(new.school) principal;
    get diagnostics told = row_count;

    if told = 0 then
        insert into public.notifications (user_id, title, message, type)
        select a.id,
               'New teacher account waiting for approval',
               format('%s signed up as a teacher at %s, which has no approved principal yet. Review the account under Teacher Accounts on your dashboard.',
                      who, coalesce(new.school, 'a school they did not name')),
               'info'
        from public.profiles a
        where a.role = 'admin';
    end if;
    return null;
end;
$$;

drop trigger if exists notify_of_teacher_signup on public.profiles;
create trigger notify_of_teacher_signup
    after insert on public.profiles
    for each row
    when (new.role = 'teacher' and new.account_status = 'pending')
    execute function public.notify_of_teacher_signup();


-- 4. The accounts list, and deciding one ----------------------------------------

-- Admins get every teacher account. A principal gets only the new accounts of
-- their own school that are waiting or were declined.
create or replace function public.teacher_accounts()
returns table (
    id uuid,
    first_name text,
    middle_name text,
    last_name text,
    email text,
    email_confirmed boolean,
    teacher_code text,
    school text,
    principal_name text,
    account_status text,
    note text,
    decided_by_name text,
    decided_at timestamptz,
    signed_up_at timestamptz
)
language plpgsql stable security definer
set search_path = public
as $$
declare
    my_role text := public.get_my_role();
    my_school text := lower(public.get_my_school());
begin
    if auth.uid() is null or my_role not in ('admin', 'principal') then
        raise exception 'Only a principal or an admin can see teacher accounts.' using errcode = '42501';
    end if;

    return query
    select p.id, p.first_name, p.middle_name, p.last_name,
           u.email::text, u.email_confirmed_at is not null,
           p.teacher_code, nullif(btrim(p.school), ''),
           (select nullif(btrim(concat_ws(' ', h.first_name, h.last_name)), '')
            from public.profiles h
            where h.id = (select head from public.approved_principals_of(p.school) head limit 1)),
           p.account_status, p.account_status_note,
           (select nullif(btrim(concat_ws(' ', d.first_name, d.last_name)), '')
            from public.profiles d where d.id = p.account_decided_by),
           p.account_decided_at, p.created_at
    from public.profiles p
    left join auth.users u on u.id = p.id
    where p.role = 'teacher'
      and (my_role = 'admin'
           or (p.account_status in ('pending', 'declined') and lower(btrim(p.school)) = my_school))
    order by (p.account_status = 'pending') desc, p.created_at desc;
end;
$$;

-- Approves, declines or removes a teacher account.
--   p_action   'approve', 'decline' (a pending account), or 'revoke' (an
--              approved one; admins only)
--   p_note     the reason; required to decline or revoke, and shown to the person
create or replace function public.decide_teacher_account(
    p_teacher_id uuid,
    p_action text,
    p_note text default null
)
returns void
language plpgsql security definer
set search_path = public
as $$
declare
    my_role text := public.get_my_role();
    person public.profiles;
    reason text := nullif(btrim(p_note), '');
begin
    if auth.uid() is null or my_role not in ('admin', 'principal') then
        raise exception 'Only a principal or an admin can decide teacher accounts.' using errcode = '42501';
    end if;

    select * into person from public.profiles where id = p_teacher_id and role = 'teacher' for update;
    -- A principal gets the same answer for another school's account as for none.
    if not found or (my_role = 'principal' and (
            lower(btrim(person.school)) is distinct from lower(public.get_my_school())
            or person.account_status not in ('pending', 'declined'))) then
        raise exception 'That account is no longer waiting for your approval. Refresh the list.';
    end if;

    if p_action = 'approve' then
        if person.account_status = 'active' then
            raise exception 'This account is already approved.';
        end if;
        if nullif(btrim(person.school), '') is null then
            raise exception 'This account has no school. Set it in the Faculty Directory first.';
        end if;
    elsif p_action = 'decline' then
        if person.account_status <> 'pending' then
            raise exception 'Only an account waiting for approval can be declined.';
        end if;
    elsif p_action = 'revoke' then
        if person.account_status <> 'active' then
            raise exception 'This account does not have access now.';
        end if;
    else
        raise exception 'Unknown action.';
    end if;
    if p_action <> 'approve' and reason is null then
        raise exception 'Give a reason. The person will see it.';
    end if;

    update public.profiles
    set account_status = case p_action when 'approve' then 'active' when 'decline' then 'declined' else 'revoked' end,
        account_status_note = reason,
        account_decided_by = auth.uid(),
        account_decided_at = now()
    where id = person.id;

    if p_action = 'approve' then
        insert into public.notifications (user_id, title, message, type) values (
            person.id, 'Account approved',
            format('Your account as a teacher at %s was approved. You can now upload your class program.', btrim(person.school)),
            'info');
    end if;
end;
$$;

revoke execute on function public.teacher_accounts() from public, anon, authenticated;
revoke execute on function public.decide_teacher_account(uuid, text, text) from public, anon, authenticated;
grant execute on function public.teacher_accounts() to authenticated;
grant execute on function public.decide_teacher_account(uuid, text, text) to authenticated;


-- 5. Unapproved teachers are left out everywhere else ---------------------------

-- Profiles and workload records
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
                  and t.account_status = 'active'
                  and lower(btrim(t.school)) = lower(public.get_my_school())
            )
        )
$$;

-- Moving a duty
create or replace function public.is_teacher_at_my_school(target uuid)
returns boolean
language sql stable security definer
set search_path = public
as $$
    select exists (
        select 1 from public.profiles t
        where t.id = target
          and t.role = 'teacher'
          and t.account_status = 'active'
          and lower(btrim(t.school)) = lower(public.get_my_school())
    )
$$;

-- Messages, and the substitute and duty lists that use the same contacts
create or replace function public.message_contacts()
returns table (id uuid, first_name text, last_name text, role text, department text, school text)
language sql stable security definer
set search_path = public
as $$
    select p.id, p.first_name, p.last_name, p.role::text, p.department,
           coalesce(nullif(btrim(p.school), ''), nullif(btrim(p.assigned_institution), ''))
    from public.profiles p
    where auth.uid() is not null
      and p.id <> auth.uid()
      and (
          public.get_my_role() = 'admin'
          or (
              public.get_my_role() in ('teacher', 'principal')
              and p.account_status = 'active'
              and lower(btrim(p.school)) = lower(public.get_my_school())
          )
          or exists (
              select 1 from public.messages m
              where (m.sender_id = auth.uid() and m.recipient_id = p.id)
                 or (m.recipient_id = auth.uid() and m.sender_id = p.id)
          )
      )
    order by p.last_name, p.first_name
$$;

drop policy if exists "messages: approved accounts send" on public.messages;
create policy "messages: approved accounts send"
    on public.messages as restrictive for insert
    to authenticated
    with check (public.get_my_role() in ('teacher', 'principal', 'admin'));

-- Assessments: if someone could answer while waiting, their report would appear
-- the moment the principal approved them, and show whose it was.
drop policy if exists "assessments: approved accounts answer" on public.burnout_assessments;
create policy "assessments: approved accounts answer"
    on public.burnout_assessments as restrictive for insert
    to authenticated
    with check (public.get_my_role() in ('teacher', 'principal', 'admin'));

-- School events
drop policy if exists "events_select" on public.events;
create policy "events_select"
    on public.events for select
    to authenticated
    using (
        created_by = auth.uid()
        or (event_type = 'schoolwide' and (
            school is null
            or (select public.get_my_role()) = 'admin'
            or ((select public.get_my_role()) in ('teacher', 'principal')
                and lower(btrim(school)) = (select lower(btrim(public.get_my_school()))))
        ))
    );

-- Burnout totals and reports, and the "at least 5 teachers" rule
create or replace function public.school_latest_assessments(p_school text)
returns table (
    teacher uuid,
    report_number text,
    ee numeric,
    dp numeric,
    pa numeric,
    risk numeric,
    year text,
    trimester smallint
)
language sql stable security definer
set search_path = public
as $$
    select t.id, a.report_no, a.ee_score::numeric, a.dp_score::numeric, a.pa_score::numeric,
           coalesce(a.risk_index::numeric,
                    round(coalesce(a.ee_score, 0)::numeric / 54 * 50
                          + coalesce(a.dp_score, 0)::numeric / 30 * 30
                          + (48 - coalesce(a.pa_score, 0)::numeric) / 48 * 20)),
           a.school_year, a.term
    from public.profiles t
    left join lateral (
        select b.* from public.burnout_assessments b
        where b.teacher_id = t.id
        order by b.created_at desc, b.id desc
        limit 1
    ) a on true
    where t.role = 'teacher'
      and t.account_status = 'active'
      and lower(btrim(t.school)) = p_school
$$;

-- The totals on the public home page
create or replace function public.get_public_landing_stats()
returns json
language sql security definer
set search_path = public
as $$
    select json_build_object(
        'teachers_tracked', (select count(*) from public.profiles where role = 'teacher' and account_status = 'active'),
        'completed_pulse', (select count(distinct a.teacher_id) from public.burnout_assessments a
                            join public.profiles p on p.id = a.teacher_id
                            where p.role = 'teacher' and p.account_status = 'active'),
        'critical_alerts', (select count(*) from public.burnout_assessments where risk_index >= 70)
    );
$$;


-- 6. The notice teachers get about a new principal ------------------------------
-- It said principals see each teacher's well-being results, which they don't.
do $do$
begin
    execute replace(
        pg_get_functiondef('public.admin_decide_principal(uuid,text,text,uuid[])'::regprocedure),
        'can now see the workload and well-being results of its teachers.',
        'can now see the workload of its teachers, and the school''''s burnout results without names.');
end $do$;


-- Check: how many teacher accounts there are of each status. Right after the
-- first run they are all 'active'.
select account_status, count(*) as teachers
from public.profiles
where role = 'teacher'
group by account_status
order by account_status;
