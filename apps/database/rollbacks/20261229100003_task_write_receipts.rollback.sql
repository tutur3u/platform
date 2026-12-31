-- Way back. Deploy the route without this function first, or accept its 503.
--
-- The receipts stay, and their clean-up too. Without them a change that was
-- saved, but whose answer was lost, could be saved a second time later and
-- write over somebody's newer decision. A later migration of its own may drop
-- both once the table is empty: at the earliest 120 days after the last change.
begin;
set local lock_timeout = '2s';
drop function public.save_task_change_once(
  uuid, uuid, uuid, uuid, text, jsonb, jsonb, jsonb
);
drop function public.save_task_list_change_once(
  uuid, uuid, uuid, uuid, text, jsonb, jsonb
);
drop function private.lock_task_change_edit(uuid, uuid);
drop function private.task_change_value(text, jsonb);
drop function private.task_list_change_value(text, jsonb);
notify pgrst, 'reload schema';
commit;
