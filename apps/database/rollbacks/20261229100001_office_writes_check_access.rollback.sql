-- Reverses apps/database/supabase/migrations/20261229100001_office_writes_check_access.sql.
-- No stored row changes, and roles already given stay. Run this only when no
-- released app calls these functions.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';
drop function if exists private.office_save_document_as_member(uuid, uuid, uuid, text, jsonb, timestamptz);
drop function if exists private.office_share_item_as_member(uuid, text, uuid, uuid, text, text, uuid, text);
drop function if exists private.office_save_item_as_member(uuid, text, uuid, uuid, integer, jsonb, integer, text);
drop function if exists private.office_lock_member_item(uuid, text, uuid, uuid);
drop function if exists private.office_lock_member(uuid, uuid);
notify pgrst, 'reload schema';
commit;
