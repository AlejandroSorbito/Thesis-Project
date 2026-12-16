-- Marking notifications as read
--
-- Lets people mark their notifications as read on the Notifications page
-- ("Mark All as Read") and see how many are new. Run this once in the Supabase
-- SQL editor; running it again is safe.
--
-- No notification is removed. If the column is new, the ones already there count
-- as unread until their owner marks them.

alter table public.notifications add column if not exists is_read boolean not null default false;

-- Marks the caller's own notifications as read, up to the newest one shown on
-- their page, so one that arrives meanwhile stays new. Returns how many changed.
create or replace function public.mark_my_notifications_read(p_until timestamptz)
returns integer
language plpgsql security definer
set search_path = public
as $$
declare
    changed integer;
begin
    update public.notifications
    set is_read = true
    where user_id = auth.uid()
      and is_read is distinct from true
      and created_at <= p_until;
    get diagnostics changed = row_count;
    return changed;
end;
$$;

revoke execute on function public.mark_my_notifications_read(timestamptz) from public, anon;
grant execute on function public.mark_my_notifications_read(timestamptz) to authenticated;


-- Check the result (expected: true, false):
select has_function_privilege('authenticated', 'public.mark_my_notifications_read(timestamptz)', 'execute') as signed_in_can_mark,
       has_function_privilege('anon', 'public.mark_my_notifications_read(timestamptz)', 'execute') as signed_out_can_mark;
