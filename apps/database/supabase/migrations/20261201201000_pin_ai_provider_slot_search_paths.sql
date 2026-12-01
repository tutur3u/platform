begin;

set local lock_timeout = '5s';
set local statement_timeout = '30s';

-- Pin search_path to pg_catalog, pg_temp on the three private platform AI
-- provider slot and operation-replay SECURITY DEFINER functions (matching the
-- sibling provider credential routines in 20261129150000). Explicit pg_temp
-- last prevents implicit pg_temp type shadowing; all referenced relations and
-- row types are already schema-qualified in private. Executed as the owning
-- definer role so ownership, SECURITY DEFINER, ACLs, and function bodies
-- remain unchanged.
set local role ai_provider_credentials_definer;

-- tuturuuu: reviewed(alter-routine-review): pins search_path to pg_catalog, pg_temp under owning role; body, SECURITY DEFINER, and ACLs unchanged
alter function private.list_platform_provider_credential_slots(text)
  set search_path = pg_catalog, pg_temp;

-- tuturuuu: reviewed(alter-routine-review): pins search_path to pg_catalog, pg_temp under owning role; body, SECURITY DEFINER, and ACLs unchanged
alter function private.platform_provider_credential_provider(uuid, text)
  set search_path = pg_catalog, pg_temp;

-- tuturuuu: reviewed(alter-routine-review): pins search_path to pg_catalog, pg_temp under owning role; body, SECURITY DEFINER, and ACLs unchanged
alter function private.replay_platform_provider_operation(uuid, uuid, uuid, text, text, bytea)
  set search_path = pg_catalog, pg_temp;

reset role;

commit;
