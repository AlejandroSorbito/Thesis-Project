-- Year started (instead of typing years in service)
--
-- Profiles now record the year a teacher or principal started in service.
-- Years in service is worked out from it, so it no longer goes out of date
-- every school year. Run this once in the Supabase SQL editor; running it
-- again is safe.

alter table public.profiles
    add column if not exists year_started smallint
    check (year_started between 1950 and 2100);

-- Existing profiles: take the year from date_started, or count back from the
-- years in service that were typed before.
update public.profiles
set year_started = coalesce(
        extract(year from date_started)::smallint,
        (extract(year from current_date) - years_in_service)::smallint
    )
where year_started is null
  and (date_started is not null or years_in_service is not null)
  and coalesce(
        extract(year from date_started),
        extract(year from current_date) - years_in_service
      ) between 1950 and 2100;

-- Keep years_in_service filled in for anything that still reads it.
create or replace function public.sync_years_in_service()
returns trigger
language plpgsql
set search_path = public
as $$
begin
    if new.year_started is not null then
        new.years_in_service := greatest(0, extract(year from current_date)::int - new.year_started);
    end if;
    return new;
end;
$$;

drop trigger if exists sync_years_in_service on public.profiles;
create trigger sync_years_in_service
    before insert or update of year_started on public.profiles
    for each row execute function public.sync_years_in_service();
