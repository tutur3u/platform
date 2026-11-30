-- Rolls back 20261130133000_workspace_ai_credit_grants: drops the grant
-- functions so no new grants can be made. The receipt table stays, because
-- the credits it records stay on their balances and in
-- public.ai_credit_transactions. Re-applying the migration reuses it, and a
-- retry of a recorded request still replays instead of crediting twice.
begin;
set local lock_timeout = '5s';

drop function if exists private.grant_workspace_ai_credits(uuid, uuid, uuid, numeric, text, numeric, uuid, uuid);
drop function if exists private.list_workspace_ai_credit_grants(uuid, integer);

commit;
