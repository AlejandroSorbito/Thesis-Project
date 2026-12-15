-- Trimesters and the class program upload lock
--
-- The admin sets the dates of the three trimesters of each school year. A
-- teacher's first class program upload in a trimester can be corrected for 7
-- days; after that it is locked until the next trimester. To fix a mistake
-- later, the teacher asks the principal to reopen it (a request in Requests for
-- Approval), which allows changes for another 7 days.
--
-- Every saved version is kept in class_program_history, now labelled with its
-- trimester, so earlier trimesters can still be opened and printed.
--
-- Run this once in the Supabase SQL editor, after the other files in this
-- folder; running it again is safe. It replaces decide_teacher_request and
-- notify_principal_of_request, so if teacher_requests.sql or
-- principal_approval.sql is ever run again, run this file again afterwards.
--
-- Until the admin enters trimester dates, uploads work as before (no lock).


-- 1. Trimester dates ------------------------------------------------------------

create table if not exists public.school_terms (
    school_year text not null check (school_year ~ '^\d{4}-\d{4}$'),
    term smallint not null check (term between 1 and 3),
    starts_on date not null,
    ends_on date not null,
    updated_by uuid default auth.uid() references public.profiles (id) on delete set null,
    updated_at timestamptz not null default now(),
    primary key (school_year, term),
    check (ends_on >= starts_on)
);

alter table public.school_terms enable row level security;

drop policy if exists "terms: signed-in users read" on public.school_terms;
create policy "terms: signed-in users read"
    on public.school_terms for select
    to authenticated
    using (true);

drop policy if exists "terms: admins add" on public.school_terms;
create policy "terms: admins add"
    on public.school_terms for insert
    to authenticated
    with check (public.get_my_role() = 'admin');

drop policy if exists "terms: admins change" on public.school_terms;
create policy "terms: admins change"
    on public.school_terms for update
    to authenticated
    using (public.get_my_role() = 'admin')
    with check (public.get_my_role() = 'admin');

drop policy if exists "terms: admins remove" on public.school_terms;
create policy "terms: admins remove"
    on public.school_terms for delete
    to authenticated
    using (public.get_my_role() = 'admin');

-- Trimesters don't overlap, come in order, and fall inside their school year.
create or replace function public.check_school_term()
returns trigger
language plpgsql
set search_path = public
as $$
declare
    first_year int := split_part(new.school_year, '-', 1)::int;
begin
    if split_part(new.school_year, '-', 2)::int <> first_year + 1 then
        raise exception 'School year % should be two consecutive years, e.g. %-%.', new.school_year, first_year, first_year + 1;
    end if;
    if extract(year from new.starts_on)::int not between first_year and first_year + 1
       or extract(year from new.ends_on)::int not between first_year and first_year + 1 then
        raise exception 'Trimester % dates must fall within SY %.', new.term, new.school_year;
    end if;
    if exists (
        select 1 from public.school_terms o
        where (o.school_year, o.term) <> (new.school_year, new.term)
          and daterange(o.starts_on, o.ends_on, '[]') && daterange(new.starts_on, new.ends_on, '[]')
    ) then
        raise exception 'Trimester % of SY % overlaps another trimester.', new.term, new.school_year;
    end if;
    if exists (
        select 1 from public.school_terms o
        where o.school_year = new.school_year
          and ((o.term < new.term and o.starts_on > new.starts_on) or (o.term > new.term and o.starts_on < new.starts_on))
    ) then
        raise exception 'The trimesters of SY % must be in order (Trimester 1 first).', new.school_year;
    end if;
    new.updated_at := now();
    return new;
end;
$$;

drop trigger if exists check_school_term on public.school_terms;
create trigger check_school_term
    before insert or update on public.school_terms
    for each row execute function public.check_school_term();


-- Admins save the three trimesters of a school year together, so moving all
-- the dates is checked against the new dates, not the old ones.
-- p_terms: [{"term": 1, "starts_on": "2026-06-15", "ends_on": "2026-09-18"}, ...]
create or replace function public.admin_set_school_terms(p_school_year text, p_terms jsonb)
returns void
language plpgsql security definer
set search_path = public
as $$
declare
    item jsonb;
begin
    if auth.uid() is null or public.get_my_role() <> 'admin' then
        raise exception 'Only an admin can set trimester dates.' using errcode = '42501';
    end if;
    if jsonb_typeof(p_terms) <> 'array' or jsonb_array_length(p_terms) <> 3 then
        raise exception 'Enter the dates of all three trimesters.';
    end if;

    delete from public.school_terms where school_year = p_school_year;
    for item in select value from jsonb_array_elements(p_terms) order by (value ->> 'term')::int loop
        insert into public.school_terms (school_year, term, starts_on, ends_on)
        values (p_school_year, (item ->> 'term')::smallint, (item ->> 'starts_on')::date, (item ->> 'ends_on')::date);
    end loop;
end;
$$;

revoke execute on function public.admin_set_school_terms(text, jsonb) from public, anon;
grant execute on function public.admin_set_school_terms(text, jsonb) to authenticated;


-- Today in the Philippines (the database clock is UTC).
create or replace function public.manila_today()
returns date
language sql stable
as $$
    select (now() at time zone 'Asia/Manila')::date
$$;

-- The trimester a class program saved on the given day belongs to: the one in
-- progress, or during a break the next one. All fields are null when no
-- trimester dates are set.
create or replace function public.term_for_day(p_day date)
returns public.school_terms
language sql stable security definer
set search_path = public
as $$
    select * from public.school_terms
    where ends_on >= p_day
    order by starts_on
    limit 1
$$;

create or replace function public.normalise_school_year(p_text text)
returns text
language sql immutable
as $$
    select (regexp_match(coalesce(p_text, ''), '(\d{4})\s*[-–]\s*(\d{4})'))[1] || '-' ||
           (regexp_match(coalesce(p_text, ''), '(\d{4})\s*[-–]\s*(\d{4})'))[2]
$$;


-- 2. Who uploaded what in each trimester ---------------------------------------

create table if not exists public.class_program_terms (
    teacher_id uuid not null references public.profiles (id) on delete cascade,
    school_year text not null,
    term smallint not null,
    first_uploaded_at timestamptz not null default now(),
    last_uploaded_at timestamptz not null default now(),
    reopened_until timestamptz,
    reopened_by uuid references public.profiles (id) on delete set null,
    primary key (teacher_id, school_year, term)
);

alter table public.class_program_terms enable row level security;

-- Teachers see their own; principals see their school's. Written only by the
-- functions below.
drop policy if exists "upload terms: own or own school" on public.class_program_terms;
create policy "upload terms: own or own school"
    on public.class_program_terms for select
    to authenticated
    using (public.can_view_teacher(teacher_id));

-- How long a first upload, or a reopened one, can still be changed.
create or replace function public.class_program_grace()
returns interval
language sql immutable
as $$ select interval '7 days' $$;

-- Called before a teacher's class program or workload rows change. Refuses the
-- change if that trimester's upload is locked; otherwise records it. Returns
-- the trimester (all null when no dates are set).
create or replace function public.claim_class_program_edit(p_teacher uuid, p_school_year text)
returns public.school_terms
language plpgsql security definer
set search_path = public
as $$
declare
    t public.school_terms := public.term_for_day(public.manila_today());
    upload public.class_program_terms;
    next_start date;
begin
    if t.term is null then
        return t;
    end if;
    if p_school_year is not null and public.normalise_school_year(p_school_year) is distinct from t.school_year then
        raise exception 'Class programs can only be saved for the current trimester (Trimester %, SY %), not SY %.',
            t.term, t.school_year, p_school_year using errcode = '42501';
    end if;

    select * into upload from public.class_program_terms
    where teacher_id = p_teacher and school_year = t.school_year and term = t.term
    for update;

    if found
       and now() > upload.first_uploaded_at + public.class_program_grace()
       and (upload.reopened_until is null or now() > upload.reopened_until) then
        select min(starts_on) into next_start from public.school_terms where starts_on > t.ends_on;
        raise exception 'Your Trimester % class program is locked%. To fix it, ask your principal to reopen it from your dashboard.',
            t.term, coalesce(' until the next trimester starts on ' || to_char(next_start, 'Mon DD, YYYY'), ' for the rest of the trimester')
            using errcode = '42501';
    end if;

    insert into public.class_program_terms (teacher_id, school_year, term)
    values (p_teacher, t.school_year, t.term)
    on conflict (teacher_id, school_year, term) do update set last_uploaded_at = now();
    return t;
end;
$$;

revoke execute on function public.claim_class_program_edit(uuid, text) from public, anon, authenticated;
revoke execute on function public.term_for_day(date) from public, anon;
grant execute on function public.term_for_day(date) to authenticated;


-- 3. The lock, checked by the database ------------------------------------------
-- Only a teacher's own changes are checked. Principals moving a duty, admins,
-- and the SQL editor are not.

create or replace function public.lock_class_program()
returns trigger
language plpgsql security definer
set search_path = public
as $$
declare
    t public.school_terms;
begin
    if auth.uid() is null or auth.uid() <> new.id or public.get_my_role() = 'admin'
       or new.class_program is not distinct from old.class_program then
        return new;
    end if;

    t := public.claim_class_program_edit(new.id, new.class_program ->> 'schoolYear');
    if t.term is not null and new.class_program is not null then
        new.class_program := new.class_program || jsonb_build_object('term', t.term, 'schoolYear', t.school_year);
    end if;
    return new;
end;
$$;

drop trigger if exists lock_class_program on public.profiles;
create trigger lock_class_program
    before update of class_program on public.profiles
    for each row execute function public.lock_class_program();

create or replace function public.lock_workload_rows()
returns trigger
language plpgsql security definer
set search_path = public
as $$
declare
    row_teacher uuid := case when tg_op = 'DELETE' then old.teacher_id else new.teacher_id end;
    row_year text := case when tg_op = 'DELETE' then old.school_year else new.school_year end;
begin
    if auth.uid() is not null and auth.uid() = row_teacher and public.get_my_role() <> 'admin' then
        perform public.claim_class_program_edit(row_teacher, row_year);
        if tg_op = 'UPDATE' and (old.teacher_id, old.school_year) is distinct from (new.teacher_id, new.school_year) then
            perform public.claim_class_program_edit(old.teacher_id, old.school_year);
        end if;
    end if;
    return case when tg_op = 'DELETE' then old else new end;
end;
$$;

drop trigger if exists lock_workload_rows on public.teaching_loads;
create trigger lock_workload_rows
    before insert or update or delete on public.teaching_loads
    for each row execute function public.lock_workload_rows();

drop trigger if exists lock_workload_rows on public.ancillary_duties;
create trigger lock_workload_rows
    before insert or update or delete on public.ancillary_duties
    for each row execute function public.lock_workload_rows();


-- 4. Saved versions are labelled with their trimester ---------------------------

alter table public.class_program_history add column if not exists term smallint;

create or replace function public.label_history_term()
returns trigger
language plpgsql
set search_path = public
as $$
begin
    new.term := case when new.class_program ->> 'term' ~ '^[1-3]$' then (new.class_program ->> 'term')::smallint end;
    return new;
end;
$$;

drop trigger if exists label_history_term on public.class_program_history;
create trigger label_history_term
    before insert on public.class_program_history
    for each row execute function public.label_history_term();


-- 5. What the teacher's dashboard shows -------------------------------------------

create or replace function public.my_class_program_status()
returns json
language plpgsql stable security definer
set search_path = public
as $$
declare
    t public.school_terms := public.term_for_day(public.manila_today());
    upload public.class_program_terms;
    editable_until timestamptz;
begin
    if auth.uid() is null then
        raise exception 'Not signed in.' using errcode = '42501';
    end if;
    if t.term is null then
        return json_build_object('term', null);
    end if;

    select * into upload from public.class_program_terms
    where teacher_id = auth.uid() and school_year = t.school_year and term = t.term;
    editable_until := greatest(upload.first_uploaded_at + public.class_program_grace(), upload.reopened_until);

    return json_build_object(
        'school_year', t.school_year,
        'term', t.term,
        'starts_on', t.starts_on,
        'ends_on', t.ends_on,
        'next_term_starts', (select min(starts_on) from public.school_terms where starts_on > t.ends_on),
        'first_uploaded_at', upload.first_uploaded_at,
        'editable_until', editable_until,
        'locked', upload.first_uploaded_at is not null and now() > editable_until,
        'reopen_pending', exists (
            select 1 from public.teacher_requests r
            where r.teacher_id = auth.uid() and r.kind = 'reupload' and r.status = 'pending'
              and r.school_year = t.school_year and r.term = t.term)
    );
end;
$$;

revoke execute on function public.my_class_program_status() from public, anon;
grant execute on function public.my_class_program_status() to authenticated;


-- 6. Asking the principal to reopen an upload -----------------------------------

alter table public.teacher_requests add column if not exists term smallint;
alter table public.teacher_requests drop constraint if exists teacher_requests_kind_check;
alter table public.teacher_requests add constraint teacher_requests_kind_check
    check (kind in ('leave', 'reallocation', 'reupload'));

-- A reopen request is for the trimester in progress, and only when it is locked.
create or replace function public.prepare_reupload_request()
returns trigger
language plpgsql security definer
set search_path = public
as $$
declare
    status json;
begin
    if new.kind <> 'reupload' then
        new.term := null;
        return new;
    end if;
    status := public.my_class_program_status();
    if (status ->> 'term') is null then
        raise exception 'No trimester dates are set, so your class program is not locked.';
    end if;
    if not (status ->> 'locked')::boolean then
        raise exception 'Your class program is not locked, so you can upload a new one now.';
    end if;
    if (status ->> 'reopen_pending')::boolean then
        raise exception 'You already asked your principal to reopen it. Wait for their answer.';
    end if;
    new.school_year := status ->> 'school_year';
    new.term := (status ->> 'term')::smallint;
    new.duty_id := null;
    new.duty_title := null;
    new.duty_hours := null;
    new.proposed_assignee_id := null;
    return new;
end;
$$;

drop trigger if exists prepare_reupload_request on public.teacher_requests;
create trigger prepare_reupload_request
    before insert on public.teacher_requests
    for each row execute function public.prepare_reupload_request();

create or replace function public.request_summary(req public.teacher_requests)
returns text
language sql stable
as $$
    select case req.kind
        when 'leave' then format('%s request for %s to %s', lower(req.leave_type),
                                 to_char(req.start_date, 'Mon DD'), to_char(req.end_date, 'Mon DD, YYYY'))
        when 'reupload' then format('request to reopen their Trimester %s class program (SY %s)', req.term, req.school_year)
        else format('request to move %s', req.duty_title)
    end
$$;

revoke execute on function public.request_summary(public.teacher_requests) from public, anon, authenticated;

create or replace function public.notify_principal_of_request()
returns trigger
language plpgsql security definer
set search_path = public
as $$
begin
    insert into public.notifications (user_id, title, message, type)
    select principal,
           case new.kind
               when 'leave' then 'New leave request'
               when 'reupload' then 'Class program reopen request'
               else 'New workload reallocation request'
           end,
           format('%s filed a %s. Review it under Requests for Approval on your dashboard.',
                  public.person_label(new.teacher_id), public.request_summary(new)),
           'info'
    from public.approved_principals_of(new.school) principal;
    return null;
end;
$$;

-- Same as teacher_requests.sql, plus: approving a reopen request lets the
-- teacher change their class program for another 7 days.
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
    reopened_until timestamptz;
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

    if p_approve and req.kind = 'reupload' then
        reopened_until := now() + public.class_program_grace();
        insert into public.class_program_terms (teacher_id, school_year, term, reopened_until, reopened_by)
        values (req.teacher_id, req.school_year, req.term, reopened_until, auth.uid())
        on conflict (teacher_id, school_year, term)
        do update set reopened_until = excluded.reopened_until, reopened_by = excluded.reopened_by;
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
        when 'reupload' then format('Trimester %s, SY %s', req.term, req.school_year)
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
        format('Your %s request (%s) was %s.%s%s',
               case req.kind when 'leave' then 'leave' when 'reupload' then 'class program reopen' else 'workload reallocation' end,
               what,
               case when p_approve then 'approved' else 'declined' end,
               case when p_approve and req.kind = 'reupload'
                    then format(' You can upload a corrected class program until %s.',
                                to_char(reopened_until at time zone 'Asia/Manila', 'Mon DD, YYYY HH12:MI AM'))
                    else '' end,
               coalesce(' Note: ' || req.decision_note, '')),
        case when p_approve then 'info' else 'warning' end
    );

    return req;
end;
$$;

revoke execute on function public.decide_teacher_request(uuid, boolean, text, uuid) from public, anon;
grant execute on function public.decide_teacher_request(uuid, boolean, text, uuid) to authenticated;


-- Check the result: the trimester dates entered so far.
select school_year, term, starts_on, ends_on from public.school_terms order by starts_on;
