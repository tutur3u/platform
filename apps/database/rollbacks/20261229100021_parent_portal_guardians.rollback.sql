-- Emergency isolation for account deletion only. Disable invitations and
-- parent access first. Keep them off until affected accounts are reconciled
-- and a forward migration restores the trigger. Preserve all family records.
-- The remaining schema and 100020, 100022 and 100023 are forward-only, except
-- the rules for reading invites and links, which have their own file for 100020.
-- Keep Learn and Teach on versions that enforce learn_access.
begin;
set local lock_timeout = '2s';
set local statement_timeout = '15s';
drop trigger if exists parent_portal_account_deleted on auth.users;
drop function if exists private.parent_portal_account_deleted();
commit;
