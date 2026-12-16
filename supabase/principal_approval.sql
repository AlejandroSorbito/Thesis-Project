-- Principal accounts need admin approval
--
-- Anyone could sign up as the principal of any school and immediately read that
-- school's teacher records. Now a new principal account waits until an admin
-- approves it on the admin dashboard. Run this once in the Supabase SQL editor,
-- after the other files in this folder; running it again is safe. If you ever
-- re-run message_contacts.sql, security_fixes.sql or teacher_requests.sql, run
-- this file again afterwards, because it replaces three of their functions.
--
--   * New principal accounts start as "pending". Until approved they can read
--     only their own profile, and get none of a principal's permissions.
--   * Admins are notified of each sign-up, with a warning when the school
--     already has an approved principal.
--   * A school has one approved principal at a time. Approving a second one
--     means explicitly replacing the first.
--   * When a principal is approved, the teachers of the school are notified.
--   * Principal accounts that already exist stay approved. Check them once in
--     the Principal Accounts list, where access can also be removed.


-- 1. Account status -----------------------------------------------------------

-- Dropped first so the school backfill below isn't checked by it on a re-run.
drop trigger if exists guard_principal_account on public.profiles;

alter table public.profiles
    add column if not exists account_status text not null default 'active',
    add column if not exists account_status_note text,
    add column if not exists account_decided_by uuid references public.profiles (id) on delete set null,
    add column if not exists account_decided_at timestamptz;

alter table public.profiles drop constraint if exists profiles_account_status_check;
alter table public.profiles add constraint profiles_account_status_check
    check (account_status in ('active', 'pending', 'declined', 'revoked'));

-- A principal with no school falls back to assigned_institution, which they can
-- edit themselves. Copy it to school, which only admins can change.
update public.profiles
set school = btrim(assigned_institution)
where role = 'principal'
  and nullif(btrim(school), '') is null
  and nullif(btrim(assigned_institution), '') is not null;


-- 2. An unapproved principal is not a principal --------------------------------
-- Every access rule asks get_my_role(), so they all refuse unapproved accounts.

create or replace function public.get_my_role()
returns text
language plpgsql security definer
set search_path = public
as $$
declare
    user_role text;
begin
    select case when p.role = 'principal' and p.account_status <> 'active'
                then 'unapproved_principal'
                else p.role::text end
    into user_role
    from public.profiles p
    where p.id = auth.uid();

    return coalesce(user_role, 'teacher');
end;
$$;


-- 3. Who is the approved principal of a school --------------------------------

create or replace function public.approved_principals_of(p_school text)
returns setof uuid
language sql stable security definer
set search_path = public
as $$
    select p.id
    from public.profiles p
    where p.role = 'principal'
      and p.account_status = 'active'
      and lower(btrim(coalesce(nullif(btrim(p.school), ''), p.assigned_institution))) = lower(btrim(p_school))
    order by p.created_at, p.id
$$;

revoke execute on function public.approved_principals_of(text) from public, anon, authenticated;


-- 4. Sign-ups start as pending, and nobody approves themselves ----------------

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
        if not by_admin then
            new.account_status := case when new.role = 'principal' then 'pending' else 'active' end;
            new.account_status_note := null;
            new.account_decided_by := null;
            new.account_decided_at := null;
        end if;
    else
        old_school := coalesce(nullif(btrim(old.school), ''), nullif(btrim(old.assigned_institution), ''));

        if by_user and (new.account_status, new.account_status_note, new.account_decided_by, new.account_decided_at)
            is distinct from (old.account_status, old.account_status_note, old.account_decided_by, old.account_decided_at) then
            raise exception 'Only an admin can approve an account.' using errcode = '42501';
        end if;
        if by_user and new.role = 'principal' and new_school is distinct from old_school then
            raise exception 'Only an admin can change a principal''s school.' using errcode = '42501';
        end if;
        -- The status is only about principal accounts.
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

create trigger guard_principal_account
    before insert or update on public.profiles
    for each row execute function public.guard_principal_account();


-- Tell the admins about each principal sign-up.
create or replace function public.notify_admins_of_principal()
returns trigger
language plpgsql security definer
set search_path = public
as $$
declare
    school_name text := coalesce(nullif(btrim(new.school), ''), nullif(btrim(new.assigned_institution), ''));
    who text := coalesce(nullif(btrim(concat_ws(' ', new.first_name, new.last_name)), ''), 'Someone');
    current_names text;
begin
    select string_agg(coalesce(nullif(btrim(concat_ws(' ', p.first_name, p.last_name)), ''), 'an unnamed account'), ', ')
    into current_names
    from public.profiles p
    where p.id in (select public.approved_principals_of(school_name));

    insert into public.notifications (user_id, title, message, type)
    select a.id,
           'Principal account waiting for approval',
           format('%s signed up as principal of %s.%s Review it under Principal Accounts on your dashboard.',
                  who, coalesce(school_name, 'a school they did not name'),
                  coalesce(' This school already has an approved principal: ' || current_names || '.', '')),
           case when current_names is null then 'info' else 'warning' end
    from public.profiles a
    where a.role = 'admin';
    return null;
end;
$$;

drop trigger if exists notify_admins_of_principal on public.profiles;
create trigger notify_admins_of_principal
    after insert on public.profiles
    for each row
    when (new.role = 'principal' and new.account_status = 'pending')
    execute function public.notify_admins_of_principal();


-- 5. What admins see and do ---------------------------------------------------

-- Every principal account, with the school's other approved principal(s), if any.
create or replace function public.admin_principal_accounts()
returns table (
    id uuid,
    first_name text,
    middle_name text,
    last_name text,
    email text,
    email_confirmed boolean,
    deped_employee_id text,
    contact_number text,
    school text,
    school_id text,
    account_status text,
    note text,
    decided_at timestamptz,
    signed_up_at timestamptz,
    current_principal_ids uuid[],
    current_principal_names text,
    teacher_count bigint
)
language plpgsql stable security definer
set search_path = public
as $$
begin
    if auth.uid() is null or public.get_my_role() <> 'admin' then
        raise exception 'Only an admin can see principal accounts.' using errcode = '42501';
    end if;

    return query
    select p.id, p.first_name, p.middle_name, p.last_name,
           u.email::text, u.email_confirmed_at is not null,
           p.deped_employee_id, p.contact_number,
           own.school,
           (select s.school_id from public.schools s
            where lower(btrim(s.school_name)) = lower(own.school) limit 1),
           p.account_status, p.account_status_note, p.account_decided_at, p.created_at,
           others.ids, others.names,
           (select count(*) from public.profiles t
            where t.role = 'teacher'
              and lower(btrim(coalesce(nullif(btrim(t.school), ''), t.assigned_institution))) = lower(own.school))
    from public.profiles p
    left join auth.users u on u.id = p.id
    cross join lateral (
        select coalesce(nullif(btrim(p.school), ''), nullif(btrim(p.assigned_institution), '')) as school
    ) own
    cross join lateral (
        select coalesce(array_agg(o.id), '{}') as ids,
               string_agg(coalesce(nullif(btrim(concat_ws(' ', o.first_name, o.last_name)), ''), 'Unnamed account'), ', ') as names
        from public.profiles o
        where o.id <> p.id and o.id in (select public.approved_principals_of(own.school))
    ) others
    where p.role = 'principal'
    order by (p.account_status = 'pending') desc, p.created_at desc;
end;
$$;


-- Approves, declines or removes a principal's access.
--   p_action   'approve', 'decline' (a pending account) or 'revoke' (an approved one)
--   p_note     the reason; required to decline or revoke, and shown to the person
--   p_replace  the approved principals the admin agreed to replace. Approval is
--              refused if the school has one who isn't listed here.
create or replace function public.admin_decide_principal(
    p_principal_id uuid,
    p_action text,
    p_note text default null,
    p_replace uuid[] default '{}'
)
returns void
language plpgsql security definer
set search_path = public
as $$
declare
    person public.profiles;
    person_school text;
    person_name text;
    reason text := nullif(btrim(p_note), '');
    current_ids uuid[];
    current_names text;
begin
    if auth.uid() is null or public.get_my_role() <> 'admin' then
        raise exception 'Only an admin can decide principal accounts.' using errcode = '42501';
    end if;

    select * into person from public.profiles where id = p_principal_id and role = 'principal' for update;
    if not found then
        raise exception 'That principal account no longer exists.';
    end if;
    person_school := coalesce(nullif(btrim(person.school), ''), nullif(btrim(person.assigned_institution), ''));
    person_name := coalesce(nullif(btrim(concat_ws(' ', person.first_name, person.last_name)), ''), 'Your principal');

    if p_action = 'approve' then
        if person.account_status = 'active' then
            raise exception 'This account is already approved.';
        end if;
        if person_school is null then
            raise exception 'This account has no school. Set it in the Faculty Directory first.';
        end if;

        perform pg_advisory_xact_lock(hashtext('principal:' || lower(person_school)));
        select array_agg(o.id),
               string_agg(coalesce(nullif(btrim(concat_ws(' ', o.first_name, o.last_name)), ''), 'an unnamed account'), ', ')
        into current_ids, current_names
        from public.profiles o
        where o.id in (select public.approved_principals_of(person_school));

        if current_ids is not null then
            if not current_ids <@ coalesce(p_replace, '{}') then
                raise exception '% already has an approved principal: %. Refresh the list and choose whether to replace them.',
                    person_school, current_names;
            end if;
            update public.profiles
            set account_status = 'revoked',
                account_status_note = format('Replaced by %s.', person_name),
                account_decided_by = auth.uid(),
                account_decided_at = now()
            where id = any (current_ids);

            insert into public.notifications (user_id, title, message, type)
            select old_id, 'Principal access ended',
                   format('%s is now the principal of %s in Kandili, so your account no longer has access to the school''s records. Contact your division office if this is a mistake.',
                          person_name, person_school),
                   'warning'
            from unnest(current_ids) as old_id;
        end if;

        update public.profiles
        set account_status = 'active',
            school = person_school,
            account_status_note = reason,
            account_decided_by = auth.uid(),
            account_decided_at = now()
        where id = person.id;

        insert into public.notifications (user_id, title, message, type) values (
            person.id, 'Account approved',
            format('Your account as principal of %s was approved.', person_school), 'info');

        insert into public.notifications (user_id, title, message, type)
        select t.id,
               'Your school''s principal on Kandili',
               format('%s was approved as the principal of %s%s, and can now see the workload of its teachers, and the school''s burnout results without names. If this is not your principal, tell your division office right away.',
                      person_name, person_school, coalesce(', replacing ' || current_names, '')),
               'info'
        from public.profiles t
        where t.role = 'teacher'
          and lower(btrim(coalesce(nullif(btrim(t.school), ''), t.assigned_institution))) = lower(person_school);

    elsif p_action in ('decline', 'revoke') then
        if reason is null then
            raise exception 'Give a reason. The person will see it.';
        end if;
        if p_action = 'decline' and person.account_status <> 'pending' then
            raise exception 'Only an account waiting for approval can be declined.';
        end if;
        if p_action = 'revoke' and person.account_status <> 'active' then
            raise exception 'This account does not have access now.';
        end if;

        update public.profiles
        set account_status = case p_action when 'decline' then 'declined' else 'revoked' end,
            account_status_note = reason,
            account_decided_by = auth.uid(),
            account_decided_at = now()
        where id = person.id;

        insert into public.notifications (user_id, title, message, type) values (
            person.id,
            case p_action when 'decline' then 'Account not approved' else 'Principal access ended' end,
            format('%s Reason: %s',
                   case p_action
                       when 'decline' then 'Your principal account was not approved.'
                       else 'Your account no longer has access to your school''s records.'
                   end, reason),
            'warning');
    else
        raise exception 'Unknown action.';
    end if;
end;
$$;

revoke execute on function public.admin_principal_accounts() from public, anon, authenticated;
revoke execute on function public.admin_decide_principal(uuid, text, text, uuid[]) from public, anon, authenticated;
grant execute on function public.admin_principal_accounts() to authenticated;
grant execute on function public.admin_decide_principal(uuid, text, text, uuid[]) to authenticated;


-- 6. Other features count only approved principals ----------------------------

create or replace function public.my_school_principal_name()
returns text
language sql stable security definer
set search_path = public
as $$
    select nullif(btrim(concat_ws(' ', p.first_name, p.last_name)), '')
    from public.profiles p
    where p.id = (select principal from public.approved_principals_of(public.get_my_school()) principal limit 1)
$$;

create or replace function public.notify_principal_of_request()
returns trigger
language plpgsql security definer
set search_path = public
as $$
begin
    insert into public.notifications (user_id, title, message, type)
    select principal,
           case new.kind when 'leave' then 'New leave request' else 'New workload reallocation request' end,
           format('%s filed a %s. Review it under Requests for Approval on your dashboard.',
                  public.person_label(new.teacher_id),
                  case new.kind
                      when 'leave' then format('%s request for %s to %s', lower(new.leave_type),
                                               to_char(new.start_date, 'Mon DD'), to_char(new.end_date, 'Mon DD, YYYY'))
                      else format('request to move %s', new.duty_title)
                  end),
           'info'
    from public.approved_principals_of(new.school) principal;
    return null;
end;
$$;

-- Messages: an unapproved principal doesn't see the school's teachers, and the
-- teachers don't see them listed as a principal.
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
              public.get_my_role() <> 'unapproved_principal'
              and (p.role <> 'principal' or p.account_status = 'active')
              and lower(coalesce(nullif(btrim(p.school), ''), nullif(btrim(p.assigned_institution), '')))
                  = lower(public.get_my_school())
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
    with check (public.get_my_role() <> 'unapproved_principal');


-- Check the result: every principal account and its status.
select p.first_name, p.last_name, p.school, p.account_status, p.created_at
from public.profiles p
where p.role = 'principal'
order by p.school, p.created_at;
