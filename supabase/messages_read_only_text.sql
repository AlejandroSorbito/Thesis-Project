-- Messages cannot be rewritten after they are sent
--
-- The update rule on messages lets the recipient change the whole row, so a
-- recipient could edit the text of a message they received. The app only ever
-- marks messages as read. This limits updates to the is_read column; the
-- existing rule (only the recipient may update) stays as it is.
-- Run this once in the Supabase SQL editor; running it again is safe.
--
-- Sending, reading and marking messages as read keep working.

revoke update on public.messages from public, anon, authenticated;
grant update (is_read) on public.messages to authenticated;


-- Check the result (expected: false, true):
select has_column_privilege('authenticated', 'public.messages', 'content', 'update') as can_edit_text,
       has_column_privilege('authenticated', 'public.messages', 'is_read', 'update') as can_mark_read;
