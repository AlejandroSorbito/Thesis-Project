-- Leave and workload reallocation requests, with principal approval
--
-- Teachers file a leave request or ask for one of their ancillary duties to be
-- moved to someone else. The principal of their school approves or declines
-- it on the principal dashboard; the teacher sees the decision on their
-- dashboard and gets a notification. Run this once in the Supabase SQL
-- editor; running it again is safe.
--
-- Who can see what:
--   * a teacher sees only their own requests;
--   * a principal sees the requests from their own school;
--   * admins do not see requests (they are personnel matters for the school).
-- Requests are never edited directly. Teachers cancel and principals decide
-- through the functions below, which check who is calling.


create table if not exists public.teacher_requests (
    id uuid primary key default gen_random_uuid(),
    teacher_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
    school text not null default '',
    kind text not null check (kind in ('leave', 'reallocation')),

    -- Leave
    leave_type text,
    start_date date,
    end_date date,
    substitute_id uuid references public.profiles (id) on delete set null,

    -- Reallocation of an ancillary duty
    school_year text,
    duty_id uuid,                -- ancillary_duties.id when filed (ids change when a class program is re-uploaded)
    duty_title text,
    duty_hours numeric,
    proposed_assignee_id uuid references public.profiles (id) on delete set null,
    effective_date date,

    reason text not null check (btrim(reason) <> ''),
    workload_snapshot text,      -- the teacher's load when they filed, e.g. "32.0 hrs (40 WLU)"
    burnout_snapshot text,       -- their latest burnout result when they filed

    status text not null default 'pending'
        check (status in ('pending', 'approved', 'declined', 'cancelled')),
    decision_note text,
    decided_by uuid references public.profiles (id) on delete set null,
    decided_at timestamptz,
    duty_moved_to uuid references public.profiles (id) on delete set null,

    created_at timestamptz not null default now(),

    constraint teacher_requests_leave_fields check (
        kind <> 'leave'
        or (leave_type is not null and start_date is not null and end_date is not null and end_date >= start_date)
    ),
    constraint teacher_requests_reallocation_fields check (
        kind <> 'reallocation' or nullif(btrim(duty_title), '') is not null
    )
);

create index if not exists teacher_requests_teacher_idx on public.teacher_requests (teacher_id, created_at desc);
create index if not exists teacher_requests_school_idx on public.teacher_requests (lower(btrim(school)), status, created_at desc);

alter table public.teacher_requests enable row level security;


-- New requests: the database fills in who filed it, their school, and the
-- starting status, whatever the browser sent.
create or replace function public.prepare_teacher_request()
returns trigger
language plpgsql security definer
set search_path = public
as $$
begin
    new.teacher_id := auth.uid();
    new.school := coalesce(public.get_my_school(), '');
    new.status := 'pending';
    new.decision_note := null;
    new.decided_by := null;
    new.decided_at := null;
    new.duty_moved_to := null;
    new.created_at := now();
    return new;
end;
$$;

drop trigger if exists prepare_teacher_request on public.teacher_requests;
create trigger prepare_teacher_request
    before insert on public.teacher_requests
    for each row execute function public.prepare_teacher_request();


-- The principal(s) of the school get a notification for each new request.
create or replace function public.notify_principal_of_request()
returns trigger
language plpgsql security definer
set search_path = public
as $$
begin
    insert into public.notifications (user_id, title, message, type)
    select p.id,
           case new.kind when 'leave' then 'New leave request' else 'New workload reallocation request' end,
           format('%s filed a %s. Review it under Requests for Approval on your dashboard.',
                  public.person_label(new.teacher_id),
                  case new.kind
                      when 'leave' then format('%s request for %s to %s', lower(new.leave_type),
                                               to_char(new.start_date, 'Mon DD'), to_char(new.end_date, 'Mon DD, YYYY'))
                      else format('request to move %s', new.duty_title)
                  end),
           'info'
    from public.profiles p
    where p.role = 'principal'
      and lower(btrim(p.school)) = lower(btrim(new.school));
    return null;
end;
$$;

drop trigger if exists notify_principal_of_request on public.teacher_requests;
create trigger notify_principal_of_request
    after insert on public.teacher_requests
    for each row execute function public.notify_principal_of_request();


drop policy if exists "requests: teachers file their own" on public.teacher_requests;
create policy "requests: teachers file their own"
    on public.teacher_requests for insert
    to authenticated
    with check (public.get_my_role() = 'teacher' and teacher_id = auth.uid());

drop policy if exists "requests: own or own school" on public.teacher_requests;
create policy "requests: own or own school"
    on public.teacher_requests for select
    to authenticated
    using (
        teacher_id = auth.uid()
        or (
            public.get_my_role() = 'principal'
            and lower(btrim(school)) = lower(btrim(public.get_my_school()))
        )
    );

-- No update or delete policies: see the functions below.


-- Helpers ---------------------------------------------------------------------

-- True if the given profile is a teacher at the signed-in principal's school.
create or replace function public.is_teacher_at_my_school(target uuid)
returns boolean
language sql stable security definer
set search_path = public
as $$
    select exists (
        select 1 from public.profiles t
        where t.id = target
          and t.role = 'teacher'
          and lower(btrim(coalesce(nullif(btrim(t.school), ''), t.assigned_institution)))
              = lower(btrim(public.get_my_school()))
    )
$$;

create or replace function public.person_label(target uuid)
returns text
language sql stable security definer
set search_path = public
as $$
    select coalesce(
        nullif(btrim(concat_ws(' ', p.first_name, p.last_name)), '') ||
            case when p.teacher_code is not null then ' (' || p.teacher_code || ')' else '' end,
        'a teacher')
    from public.profiles p
    where p.id = target
$$;

-- Moves one ancillary duty from one teacher to another. Only for a principal,
-- and only between teachers of their own school. Both teachers get a
-- notification. Returns the duty's title.
create or replace function public.move_ancillary_duty(
    p_duty_id uuid,
    p_to_teacher uuid,
    p_note text default null
)
returns text
language plpgsql security definer
set search_path = public
as $$
declare
    duty record;
    principal_name text;
begin
    if public.get_my_role() <> 'principal' then
        raise exception 'Only a principal can move duties between teachers.' using errcode = '42501';
    end if;

    select * into duty from public.ancillary_duties where id = p_duty_id for update;
    if not found then
        raise exception 'That duty no longer exists. The teacher may have re-uploaded their class program; refresh the page.';
    end if;
    if not public.is_teacher_at_my_school(duty.teacher_id) then
        raise exception 'That duty does not belong to a teacher at your school.' using errcode = '42501';
    end if;
    if not public.is_teacher_at_my_school(p_to_teacher) then
        raise exception 'The receiving teacher must be a teacher at your school.' using errcode = '42501';
    end if;
    if duty.teacher_id = p_to_teacher then
        raise exception 'The duty already belongs to that teacher.';
    end if;

    update public.ancillary_duties set teacher_id = p_to_teacher where id = p_duty_id;

    principal_name := coalesce(public.person_label(auth.uid()), 'Your principal');

    insert into public.notifications (user_id, title, message, type) values
        (duty.teacher_id, 'Duty reassigned',
         format('%s (%s hrs/week) was moved from your workload to %s by %s.%s',
                duty.duty_title, duty.hours_per_week, public.person_label(p_to_teacher), principal_name,
                coalesce(' Note: ' || nullif(btrim(p_note), ''), '')),
         'info'),
        (p_to_teacher, 'New duty assigned',
         format('%s (%s hrs/week) was moved to your workload from %s by %s.%s',
                duty.duty_title, duty.hours_per_week, public.person_label(duty.teacher_id), principal_name,
                coalesce(' Note: ' || nullif(btrim(p_note), ''), '')),
         'info');

    return duty.duty_title;
end;
$$;


-- Teacher cancels one of their own pending requests.
create or replace function public.cancel_teacher_request(p_request_id uuid)
returns void
language plpgsql security definer
set search_path = public
as $$
begin
    update public.teacher_requests
    set status = 'cancelled', decided_at = now(), decided_by = auth.uid()
    where id = p_request_id and teacher_id = auth.uid() and status = 'pending';
    if not found then
        raise exception 'Only your own pending requests can be cancelled.';
    end if;
end;
$$;


-- Principal approves or declines a pending request from their school. For an
-- approved reallocation, p_move_to (if given) receives the duty.
create or replace function public.decide_teacher_request(
    p_request_id uuid,
    p_approve boolean,
    p_note text default null,
    p_move_to uuid default null
)
returns public.teacher_requests
language plpgsql security definer
set search_path = public
as $$
declare
    req public.teacher_requests;
    duty_row uuid;
    what text;
begin
    if public.get_my_role() <> 'principal' then
        raise exception 'Only a principal can decide requests.' using errcode = '42501';
    end if;

    select * into req from public.teacher_requests where id = p_request_id for update;
    if not found or lower(btrim(req.school)) <> lower(btrim(coalesce(public.get_my_school(), ''))) then
        raise exception 'Request not found at your school.' using errcode = '42501';
    end if;
    if req.status <> 'pending' then
        raise exception 'This request was already %.', req.status;
    end if;
    if not p_approve and nullif(btrim(p_note), '') is null then
        raise exception 'Give the teacher a reason when declining.';
    end if;

    if p_approve and req.kind = 'reallocation' and p_move_to is not null then
        -- The duty id changes when the teacher re-uploads their class program,
        -- so fall back to the same title in the same school year.
        select id into duty_row from public.ancillary_duties
        where teacher_id = req.teacher_id
          and (id = req.duty_id
               or (lower(btrim(duty_title)) = lower(btrim(req.duty_title))
                   and school_year is not distinct from req.school_year))
        order by (id = req.duty_id) is true desc
        limit 1;
        if duty_row is null then
            raise exception 'The duty "%" is no longer in this teacher''s workload, so it cannot be moved. Approve without moving it, or decline.', req.duty_title;
        end if;
        perform public.move_ancillary_duty(duty_row, p_move_to, p_note);
        req.duty_moved_to := p_move_to;
    end if;

    update public.teacher_requests
    set status = case when p_approve then 'approved' else 'declined' end,
        decision_note = nullif(btrim(p_note), ''),
        decided_by = auth.uid(),
        decided_at = now(),
        duty_moved_to = req.duty_moved_to
    where id = p_request_id
    returning * into req;

    what := case req.kind
        when 'leave' then format('%s, %s to %s', req.leave_type, to_char(req.start_date, 'Mon DD'), to_char(req.end_date, 'Mon DD, YYYY'))
        else format('moving %s', req.duty_title)
    end;

    if p_approve and req.kind = 'leave' and req.substitute_id is not null then
        insert into public.notifications (user_id, title, message, type) values (
            req.substitute_id,
            'You are covering a class',
            format('%s is on %s. You were named as their substitute.%s',
                   public.person_label(req.teacher_id), what,
                   coalesce(' Note: ' || req.decision_note, '')),
            'info'
        );
    end if;

    insert into public.notifications (user_id, title, message, type) values (
        req.teacher_id,
        case when p_approve then 'Request approved' else 'Request declined' end,
        format('Your %s request (%s) was %s.%s',
               case req.kind when 'leave' then 'leave' else 'workload reallocation' end,
               what,
               case when p_approve then 'approved' else 'declined' end,
               coalesce(' Note: ' || req.decision_note, '')),
        case when p_approve then 'info' else 'warning' end
    );

    return req;
end;
$$;

revoke execute on function public.move_ancillary_duty(uuid, uuid, text) from public, anon;
revoke execute on function public.cancel_teacher_request(uuid) from public, anon;
revoke execute on function public.decide_teacher_request(uuid, boolean, text, uuid) from public, anon;
grant execute on function public.move_ancillary_duty(uuid, uuid, text) to authenticated;
grant execute on function public.cancel_teacher_request(uuid) to authenticated;
grant execute on function public.decide_teacher_request(uuid, boolean, text, uuid) to authenticated;
