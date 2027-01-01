-- Drops version proof and conditional creation. Entries and operation keys stay.
begin;
set local lock_timeout = '5s';

drop function public.record_habit_tracker_entry_if_absent(
  uuid, uuid, uuid, text, text, text, date, timestamptz, jsonb, numeric, text, text[]
);
drop function public.habit_tracker_entry_operation_state(uuid, uuid, uuid, text);

drop trigger workspace_habit_tracker_entry_receipts_revision
  on public.workspace_habit_tracker_entry_receipts;
drop trigger workspace_habit_tracker_entries_revision
  on public.workspace_habit_tracker_entries;
drop function public.capture_habit_tracker_entry_receipt_revision();
drop function public.set_habit_tracker_entry_revision();

alter table public.workspace_habit_tracker_entry_receipts drop column entry_revision;
alter table public.workspace_habit_tracker_entries drop column revision;
commit;
