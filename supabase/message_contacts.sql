-- Message contacts
--
-- Teachers can't read other people's profiles, so the Messages page had no one
-- to send to and couldn't show who a message came from. This function returns
-- only names, roles and schools, for the people the signed-in user may
-- message: everyone at their school, plus anyone they have already exchanged
-- messages with. Admins get everyone. Run this once in the Supabase SQL editor.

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
          or lower(coalesce(nullif(btrim(p.school), ''), nullif(btrim(p.assigned_institution), '')))
             = lower(public.get_my_school())
          or exists (
              select 1 from public.messages m
              where (m.sender_id = auth.uid() and m.recipient_id = p.id)
                 or (m.recipient_id = auth.uid() and m.sender_id = p.id)
          )
      )
    order by p.last_name, p.first_name
$$;

revoke execute on function public.message_contacts() from public, anon;
grant execute on function public.message_contacts() to authenticated;
