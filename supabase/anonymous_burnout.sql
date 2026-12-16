-- Burnout results are anonymous to principals
--
-- Run this in the Supabase SQL editor, after principal_approval.sql,
-- school_terms.sql and assessment_terms.sql; running it again is safe. If
-- security_fixes.sql is ever run again, run this file again afterwards,
-- because that file lets principals and admins read every teacher's results.
-- Publish the updated website first: the older principal pages would show every
-- teacher as unassessed once this has run.
--
-- Before this, a principal could match burnout results to names. From now on:
--
--   1. Only the teacher can read their own assessments. Principals and admins
--      cannot read the table at all.
--   2. Each assessment has a random report number.
--   3. Approved principals get the latest result of each teacher at their school
--      as a list of report numbers and scores, with nothing that says whose
--      they are.
--   4. They also get school totals and the average risk per workload level.
--   5. Nothing but the number of teachers assessed is returned until 5 teachers
--      at the school have taken the assessment.
--   6. Reminders go to the teachers who have never taken it. The principal only
--      learns how many were sent.
--   7. Requests no longer carry the teacher's burnout result. THIS CLEARS the
--      copies saved in earlier requests; the assessments are not changed.


-- 1. Only the teacher reads their own assessments --------------------------------

alter table public.burnout_assessments enable row level security;

-- Same name as in security_fixes.sql, so this replaces that rule.
drop policy if exists "assessments_select" on public.burnout_assessments;
create policy "assessments_select"
    on public.burnout_assessments for select
    to authenticated
    using (teacher_id = auth.uid());

-- A restrictive policy applies on top of every other policy, so no other rule
-- can open the table to anyone else. It covers changes too: a principal who
-- could add a result for a teacher would see which report number it replaced.
drop policy if exists "assessments: own rows only" on public.burnout_assessments;
create policy "assessments: own rows only"
    on public.burnout_assessments as restrictive for all
    to public
    using (teacher_id = auth.uid())
    with check (teacher_id = auth.uid());


-- 2. Report numbers --------------------------------------------------------------
-- 10 random characters, e.g. 7F3A9-C21E0. They say nothing about the teacher, the
-- date or the order.

alter table public.burnout_assessments add column if not exists report_no text;

create or replace function public.new_burnout_report_no()
returns text
language sql volatile
set search_path = public
as $$
    select substr(code, 1, 5) || '-' || substr(code, 6, 5)
    from (select upper(replace(gen_random_uuid()::text, '-', '')) as code) c
$$;

revoke execute on function public.new_burnout_report_no() from public, anon, authenticated;

-- Always set here, so nobody can choose or change one.
create or replace function public.set_burnout_report_no()
returns trigger
language plpgsql security definer
set search_path = public
as $$
begin
    if tg_op = 'UPDATE' and old.report_no is not null then
        new.report_no := old.report_no;
    else
        new.report_no := public.new_burnout_report_no();
    end if;
    return new;
end;
$$;

drop trigger if exists set_burnout_report_no on public.burnout_assessments;
create trigger set_burnout_report_no
    before insert or update on public.burnout_assessments
    for each row execute function public.set_burnout_report_no();

-- Existing assessments get theirs from the trigger.
update public.burnout_assessments set report_no = null where report_no is null;

alter table public.burnout_assessments alter column report_no set not null;
create unique index if not exists burnout_assessments_report_no_key
    on public.burnout_assessments (report_no);


-- 3. Workload, worked out as on the website ---------------------------------------
-- The same rules as calculateWLUDetails and forSchoolYear in
-- static/js/workloadManager.js. If those change, change these too. None of these
-- helpers can be called from the website.

-- The number a text starts with, or 0 (like parseFloat).
create or replace function public.leading_number(p_text text)
returns double precision
language sql immutable
as $$
    select coalesce(substring(p_text from '^\s*([+-]?(?:\d{1,9}(?:\.\d{0,9})?|\.\d{1,9}))')::double precision, 0)
$$;

-- Minutes since midnight of "7:30", "1:00" (afternoon) or "2:00 PM"; null if unreadable.
create or replace function public.clock_minutes(p_text text)
returns integer
language plpgsql immutable
as $$
declare
    s text := upper(coalesce(p_text, ''));
    is_pm boolean := s like '%PM%';
    is_am boolean := s like '%AM%';
    h integer;
    m integer;
begin
    s := regexp_replace(regexp_replace(s, 'AM|PM', '', 'g'), '^\s+|\s+$', '', 'g');
    h := substring(split_part(s, ':', 1) from '^\s*\+?(\d{1,6})')::integer;
    if h is null then
        return null;
    end if;
    m := coalesce(substring(split_part(s, ':', 2) from '^\s*\+?(\d{1,6})')::integer, 0);
    if is_pm then
        if h < 12 then h := h + 12; end if;
    elsif is_am then
        if h = 12 then h := 0; end if;
    elsif h between 1 and 6 then
        h := h + 12;   -- class programs write afternoon times without PM
    end if;
    return h * 60 + m;
end;
$$;

-- Length of a class program period such as "7:00 - 7:50".
create or replace function public.period_minutes(p_time text)
returns integer
language plpgsql immutable
as $$
declare
    starts integer;
    ends integer;
begin
    if position('-' in coalesce(p_time, '')) = 0 then
        return 0;
    end if;
    starts := public.clock_minutes(split_part(p_time, '-', 1));
    ends := public.clock_minutes(split_part(p_time, '-', 2));
    if starts is null or ends is null then
        return 0;
    end if;
    if ends < starts and ends + 720 > starts then
        ends := ends + 720;   -- e.g. 11:00 - 1:00
    end if;
    return greatest(0, ends - starts);
end;
$$;

-- A subject name without extra spaces or capitals.
create or replace function public.subject_key(p_text text)
returns text
language sql immutable
as $$
    select lower(regexp_replace(regexp_replace(coalesce(p_text, ''), '\s+', ' ', 'g'), '^ | $', '', 'g'))
$$;

-- Teaching minutes per week in a class program: no breaks or vacant periods, and
-- only the subjects the teacher ticked (all of them if none were ever chosen).
create or replace function public.class_program_minutes(p_program jsonb)
returns double precision
language plpgsql immutable
as $$
declare
    taught text[];
    total double precision;
begin
    if jsonb_typeof(p_program -> 'scheduleMatrix') is distinct from 'array' then
        return 0;
    end if;
    if jsonb_typeof(p_program -> 'taughtSubjects') = 'array' then
        taught := array(select public.subject_key(s) from jsonb_array_elements_text(p_program -> 'taughtSubjects') s);
    end if;

    select sum(subject_minutes) into total
    from (
        select sum(p.minutes) as subject_minutes
        from jsonb_array_elements(p_program -> 'scheduleMatrix') r
        cross join lateral (
            select coalesce(
                nullif(coalesce(substring(r ->> 'min' from '^\s*([+-]?\d{1,6})')::integer, 0), 0),
                case when jsonb_typeof(r -> 'time') = 'string' then public.period_minutes(r ->> 'time') else 0 end
            ) as minutes
        ) p
        cross join lateral unnest(array['mon', 'tue', 'wed', 'thu', 'fri']) as d(day)
        cross join lateral (select public.subject_key(r ->> d.day) as subject) c
        where jsonb_typeof(r) = 'object'
          and c.subject <> ''
          and c.subject !~ 'flag ceremony|health break|recess|break|lunch|vacant|free period|preparation'
          and (taught is null or c.subject = any (taught))
        group by c.subject
        having sum(p.minutes) > 0
    ) subjects;
    return coalesce(total, 0);
end;
$$;

-- One teacher's workload (WLU) in a school year.
create or replace function public.teacher_wlu(p_teacher uuid, p_school_year text)
returns numeric
language plpgsql stable security definer
set search_path = public
as $$
declare
    teaching_hours double precision;
    ancillary_hours double precision;
    special_hours double precision;
    program jsonb;
    program_year text;
    program_hours double precision;
begin
    select coalesce(sum(public.leading_number(l.minutes_per_week::text)), 0) / 60
    into teaching_hours
    from public.teaching_loads l
    where l.teacher_id = p_teacher and public.normalise_school_year(l.school_year) = p_school_year;

    -- Coordinator-type duties weigh 2.0, the others 1.5.
    select coalesce(sum(d.hours) filter (where not d.special), 0), coalesce(sum(d.hours) filter (where d.special), 0)
    into ancillary_hours, special_hours
    from (
        select public.leading_number(a.hours_per_week::text) as hours,
               lower(coalesce(a.duty_title, '')) ~ 'coordinator|chair|paper|master teacher|sdrrm' as special
        from public.ancillary_duties a
        where a.teacher_id = p_teacher and public.normalise_school_year(a.school_year) = p_school_year
    ) d;

    -- No teaching loads recorded: use the uploaded class program, unless it is
    -- for another school year.
    if teaching_hours = 0 then
        select class_program into program from public.profiles where id = p_teacher;
        program_year := public.normalise_school_year(program ->> 'schoolYear');
        if program_year is not null and program_year <> p_school_year then
            program := null;
        end if;
        program_hours := public.class_program_minutes(program) / 60;
        if program_hours > 0 then
            teaching_hours := program_hours;
        elsif public.leading_number(program ->> 'coreHours') > 0 then
            teaching_hours := public.leading_number(program ->> 'coreHours');
        elsif public.leading_number(program ->> 'totalLogged') > 0 then
            teaching_hours := public.leading_number(program ->> 'totalLogged');
        end if;
        if ancillary_hours = 0 and special_hours = 0 and public.leading_number(program ->> 'ancillaryHours') > 0 then
            ancillary_hours := public.leading_number(program ->> 'ancillaryHours');
        end if;
    end if;

    return round((teaching_hours + ancillary_hours * 1.5 + special_hours * 2.0)::numeric, 2);
end;
$$;

-- No hours at all means nothing was recorded, so there is no level.
create or replace function public.workload_level_of(p_wlu numeric)
returns text
language sql immutable
as $$
    select case when coalesce(p_wlu, 0) = 0 then null
                when p_wlu > 75 then 'overload'
                when p_wlu >= 66 then 'maximized'
                when p_wlu >= 54 then 'high'
                when p_wlu >= 36 then 'optimal'
                else 'underload' end
$$;

revoke execute on function public.leading_number(text) from public, anon, authenticated;
revoke execute on function public.clock_minutes(text) from public, anon, authenticated;
revoke execute on function public.period_minutes(text) from public, anon, authenticated;
revoke execute on function public.subject_key(text) from public, anon, authenticated;
revoke execute on function public.class_program_minutes(jsonb) from public, anon, authenticated;
revoke execute on function public.teacher_wlu(uuid, text) from public, anon, authenticated;
revoke execute on function public.workload_level_of(numeric) from public, anon, authenticated;


-- 4. What principals see -----------------------------------------------------------

-- The fewest assessed teachers a school, or a workload level, needs before
-- anything about their results is shown.
create or replace function public.burnout_minimum_group()
returns integer
language sql immutable
as $$ select 5 $$;

-- The school of the signed-in principal. Refuses everyone else.
create or replace function public.burnout_viewer_school()
returns text
language plpgsql stable security definer
set search_path = public
as $$
declare
    my_school text := lower(btrim(public.get_my_school()));
begin
    if auth.uid() is null or not exists (
        select 1 from public.profiles p
        where p.id = auth.uid() and p.role = 'principal' and p.account_status = 'active'
    ) then
        raise exception 'Only an approved principal can see the burnout results of a school.' using errcode = '42501';
    end if;
    if coalesce(my_school, '') = '' then
        raise exception 'No school assigned to your profile. Please contact Admin.' using errcode = '42501';
    end if;
    return my_school;
end;
$$;

-- Every teacher of a school, with their latest assessment if they have one.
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
    where t.role = 'teacher' and lower(btrim(t.school)) = p_school
$$;

revoke execute on function public.burnout_minimum_group() from public, anon, authenticated;
revoke execute on function public.burnout_viewer_school() from public, anon, authenticated;
revoke execute on function public.school_latest_assessments(text) from public, anon, authenticated;


-- The latest result of each teacher at the principal's school, by report number.
-- Empty until enough teachers have taken the assessment.
create or replace function public.principal_burnout_reports()
returns table (
    report_no text,
    ee_score numeric,
    dp_score numeric,
    pa_score numeric,
    risk_index numeric,
    school_year text,
    term smallint
)
language plpgsql stable security definer
set search_path = public
as $$
declare
    my_school text := public.burnout_viewer_school();
begin
    if (select count(s.report_number) from public.school_latest_assessments(my_school) s)
       < public.burnout_minimum_group() then
        return;
    end if;
    return query
    select s.report_number, s.ee, s.dp, s.pa, s.risk, s.year, s.trimester
    from public.school_latest_assessments(my_school) s
    where s.report_number is not null
    order by s.report_number;
end;
$$;

-- School totals. Until enough teachers have taken the assessment it returns only
-- how many have and have not.
--
-- A workload level with too few assessed teachers is left out (null). If the
-- levels left out hold fewer than 5 teachers in all, the smallest other level is
-- left out too: otherwise the missing average could be worked out by subtracting
-- the others from the school's. Level averages are rounded to the nearest 5, so
-- that a change in one teacher's workload doesn't give their result away.
create or replace function public.principal_burnout_summary()
returns json
language plpgsql stable security definer
set search_path = public
as $$
declare
    my_school text := public.burnout_viewer_school();
    minimum integer := public.burnout_minimum_group();
    today date := public.manila_today();
    first_year integer := extract(year from today)::integer - case when extract(month from today) >= 6 then 0 else 1 end;
    this_year text := first_year || '-' || (first_year + 1);
    assessed_count integer;
    teacher_count integer;
    totals json;
    level_list json;
begin
    select count(s.report_number), count(*) into assessed_count, teacher_count
    from public.school_latest_assessments(my_school) s;

    if assessed_count < minimum then
        return json_build_object(
            'assessed', assessed_count,
            'not_assessed', teacher_count - assessed_count,
            'minimum', minimum,
            'results_shown', false
        );
    end if;

    with groups as (
        select public.workload_level_of(public.teacher_wlu(s.teacher, this_year)) as level,
               count(*) as people,
               avg(s.risk) as average
        from public.school_latest_assessments(my_school) s
        where s.report_number is not null
        group by 1
    ), ranked as (
        select g.*,
               g.people >= minimum as big_enough,
               row_number() over (partition by g.people >= minimum order by g.people, g.level) as size_rank,
               coalesce(sum(g.people) filter (where g.people < minimum) over (), 0) as left_out
        from groups g
    ), shown as (
        select r.level, (round(r.average / 5) * 5)::integer as average
        from ranked r
        where r.big_enough
          and not (r.left_out between 1 and minimum - 1 and r.size_rank = 1)
    )
    select json_agg(json_build_object('level', names.level, 'average_risk', shown.average) order by names.position)
    into level_list
    from unnest(array['underload', 'optimal', 'high', 'maximized', 'overload']) with ordinality as names(level, position)
    left join shown on shown.level = names.level;

    select json_build_object(
        'assessed', assessed_count,
        'not_assessed', teacher_count - assessed_count,
        'minimum', minimum,
        'results_shown', true,
        'average_risk', round(avg(s.risk), 1),
        'low', count(*) filter (where s.risk < 40),
        'moderate', count(*) filter (where s.risk >= 40 and s.risk < 70),
        'high', count(*) filter (where s.risk >= 70),
        'workload_levels', level_list
    ) into totals
    from public.school_latest_assessments(my_school) s
    where s.report_number is not null;
    return totals;
end;
$$;

-- Reminds the teachers of the principal's school who have never taken the
-- assessment. Returns only how many reminders were sent.
create or replace function public.send_assessment_reminder()
returns integer
language plpgsql security definer
set search_path = public
as $$
declare
    my_school text := public.burnout_viewer_school();
    t public.school_terms := public.term_for_day(public.manila_today());
    sent integer;
begin
    if t.term is not null and not public.assessment_is_open(t.school_year, t.term) then
        raise exception 'The burnout assessment is closed for this trimester, so teachers cannot answer it yet. The admin can open it.';
    end if;
    insert into public.notifications (user_id, title, message, type)
    select s.teacher, 'Burnout assessment reminder',
           'Please take the burnout risk assessment when you have a few minutes. Open Burnout Assessment from your menu to start. Your principal does not see who receives this reminder.',
           'info'
    from public.school_latest_assessments(my_school) s
    where s.report_number is null;
    get diagnostics sent = row_count;
    return sent;
end;
$$;

revoke execute on function public.principal_burnout_reports() from public, anon;
revoke execute on function public.principal_burnout_summary() from public, anon;
revoke execute on function public.send_assessment_reminder() from public, anon;
grant execute on function public.principal_burnout_reports() to authenticated;
grant execute on function public.principal_burnout_summary() to authenticated;
grant execute on function public.send_assessment_reminder() to authenticated;


-- 5. Requests don't carry burnout results ------------------------------------------
-- A leave or reallocation request saved the teacher's latest result, which the
-- principal saw beside their name. Its own trigger, so it stays in place if
-- teacher_requests.sql is run again.

create or replace function public.drop_burnout_snapshot()
returns trigger
language plpgsql
set search_path = public
as $$
begin
    new.burnout_snapshot := null;
    return new;
end;
$$;

drop trigger if exists drop_burnout_snapshot on public.teacher_requests;
create trigger drop_burnout_snapshot
    before insert or update on public.teacher_requests
    for each row execute function public.drop_burnout_snapshot();

update public.teacher_requests set burnout_snapshot = null where burnout_snapshot is not null;


-- Check: everything in the database that can reach the results. Expect the two
-- policies above, the existing rules for adding results, and these functions:
--   can be called when signed in: my_assessment_status, principal_burnout_reports,
--     principal_burnout_summary, send_assessment_reminder
--   cannot be called: school_latest_assessments
--   can be called, even signed out: get_public_landing_stats (the landing page)
-- Look into any other function that can be called, and any view.
select 'policy' as kind, policyname::text as name,
       format('%s, %s', cmd, lower(permissive)) as detail
from pg_policies
where schemaname = 'public' and tablename = 'burnout_assessments'
union all
select 'function', p.proname::text,
       case when has_function_privilege('anon', p.oid, 'execute') then 'can be called, even signed out'
            when has_function_privilege('authenticated', p.oid, 'execute') then 'can be called when signed in'
            else 'cannot be called from the website' end
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public' and p.prokind = 'f' and p.prorettype <> 'trigger'::regtype
  and (pg_get_functiondef(p.oid) like '%burnout_assessments%' or pg_get_functiondef(p.oid) like '%school_latest_assessments%')
union all
select 'view', c.relname::text, 'check what it shows'
from pg_class c
join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public' and c.relkind in ('v', 'm') and pg_get_viewdef(c.oid) like '%burnout_assessments%'
order by 1, 2;
