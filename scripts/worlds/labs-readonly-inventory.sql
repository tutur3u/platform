-- Run each section separately on its named database using a read-only role.
-- Results contain counts and schema or timestamp metadata.

-- Section A — Supabase
BEGIN;
SET TRANSACTION READ ONLY;

SELECT 'hive_members' AS table_name,
       pg_catalog.count(*) AS row_count,
       pg_catalog.max(created_at) AS latest_created_at,
       pg_catalog.max(updated_at) AS latest_updated_at,
       pg_catalog.count(DISTINCT user_id) AS distinct_member_count
FROM public.hive_members;

SELECT 'hive_servers' AS table_name,
       pg_catalog.count(*) AS row_count,
       pg_catalog.max(created_at) AS latest_created_at,
       pg_catalog.max(updated_at) AS latest_updated_at
FROM public.hive_servers;

SELECT 'hive_world_states' AS table_name,
       pg_catalog.count(*) AS row_count,
       pg_catalog.max(updated_at) AS latest_updated_at
FROM public.hive_world_states;

SELECT 'hive_world_events' AS table_name,
       pg_catalog.count(*) AS row_count,
       pg_catalog.max(created_at) AS latest_created_at
FROM public.hive_world_events;

SELECT 'hive_npcs' AS table_name,
       pg_catalog.count(*) AS row_count,
       pg_catalog.max(created_at) AS latest_created_at,
       pg_catalog.max(updated_at) AS latest_updated_at
FROM public.hive_npcs;

SELECT 'hive_npc_memories' AS table_name,
       pg_catalog.count(*) AS row_count,
       pg_catalog.max(created_at) AS latest_created_at
FROM public.hive_npc_memories;

SELECT 'hive_npc_runs' AS table_name,
       pg_catalog.count(*) AS row_count,
       pg_catalog.max(created_at) AS latest_created_at
FROM public.hive_npc_runs;

SELECT 'hive_workflows' AS table_name,
       pg_catalog.count(*) AS row_count,
       pg_catalog.max(created_at) AS latest_created_at,
       pg_catalog.max(updated_at) AS latest_updated_at
FROM public.hive_workflows;

SELECT 'hive_workflow_runs' AS table_name,
       pg_catalog.count(*) AS row_count,
       pg_catalog.max(created_at) AS latest_created_at
FROM public.hive_workflow_runs;

SELECT 'hive_research_sessions' AS table_name,
       pg_catalog.count(*) AS row_count,
       pg_catalog.max(created_at) AS latest_created_at,
       pg_catalog.max(updated_at) AS latest_updated_at
FROM public.hive_research_sessions;

SELECT 'hive_research_session_events' AS table_name,
       pg_catalog.count(*) AS row_count,
       pg_catalog.max(created_at) AS latest_created_at
FROM public.hive_research_session_events;

SELECT 'mind_boards' AS table_name,
       pg_catalog.count(*) AS row_count,
       pg_catalog.count(DISTINCT ws_id) AS distinct_workspace_count
FROM private.mind_boards;

SELECT 'mind_nodes' AS table_name,
       pg_catalog.count(*) AS row_count
FROM private.mind_nodes;

SELECT 'workspace_world_drafts' AS table_name,
       pg_catalog.count(*) AS row_count
FROM private.workspace_world_drafts;

SELECT 'reserved_handles' AS table_name,
       pg_catalog.count(*) AS row_count
FROM public.workspaces
WHERE handle IN ('worlds', 'mind', 'hive');

ROLLBACK;

-- Section B — Hive dedicated Postgres
BEGIN;
SET TRANSACTION READ ONLY;

SELECT 'hive_members' AS table_name,
       pg_catalog.count(*) AS row_count,
       pg_catalog.max(created_at) AS latest_created_at,
       pg_catalog.max(updated_at) AS latest_updated_at
FROM public.hive_members;

SELECT 'hive_access_requests' AS table_name,
       pg_catalog.count(*) AS row_count,
       pg_catalog.max(created_at) AS latest_created_at,
       pg_catalog.max(updated_at) AS latest_updated_at
FROM public.hive_access_requests;

SELECT 'hive_servers' AS table_name,
       pg_catalog.count(*) AS row_count,
       pg_catalog.max(created_at) AS latest_created_at,
       pg_catalog.max(updated_at) AS latest_updated_at
FROM public.hive_servers;

SELECT 'hive_world_states' AS table_name,
       pg_catalog.count(*) AS row_count,
       pg_catalog.max(updated_at) AS latest_updated_at
FROM public.hive_world_states;

SELECT 'hive_world_events' AS table_name,
       pg_catalog.count(*) AS row_count,
       pg_catalog.max(created_at) AS latest_created_at
FROM public.hive_world_events;

SELECT 'hive_research_sessions' AS table_name,
       pg_catalog.count(*) AS row_count,
       pg_catalog.max(created_at) AS latest_created_at,
       pg_catalog.max(updated_at) AS latest_updated_at
FROM public.hive_research_sessions;

SELECT 'hive_research_session_events' AS table_name,
       pg_catalog.count(*) AS row_count,
       pg_catalog.max(created_at) AS latest_created_at
FROM public.hive_research_session_events;

SELECT 'hive_crdt_updates' AS table_name,
       pg_catalog.count(*) AS row_count,
       pg_catalog.max(created_at) AS latest_created_at
FROM public.hive_crdt_updates;

SELECT 'hive_npcs' AS table_name,
       pg_catalog.count(*) AS row_count,
       pg_catalog.max(created_at) AS latest_created_at,
       pg_catalog.max(updated_at) AS latest_updated_at
FROM public.hive_npcs;

SELECT 'hive_npc_needs' AS table_name,
       pg_catalog.count(*) AS row_count,
       pg_catalog.max(updated_at) AS latest_updated_at
FROM public.hive_npc_needs;

SELECT 'hive_npc_wallets' AS table_name,
       pg_catalog.count(*) AS row_count,
       pg_catalog.max(updated_at) AS latest_updated_at
FROM public.hive_npc_wallets;

SELECT 'hive_npc_memories' AS table_name,
       pg_catalog.count(*) AS row_count,
       pg_catalog.max(created_at) AS latest_created_at
FROM public.hive_npc_memories;

SELECT 'hive_npc_runs' AS table_name,
       pg_catalog.count(*) AS row_count,
       pg_catalog.max(created_at) AS latest_created_at
FROM public.hive_npc_runs;

SELECT 'hive_ledger_entries' AS table_name,
       pg_catalog.count(*) AS row_count,
       pg_catalog.max(created_at) AS latest_created_at
FROM public.hive_ledger_entries;

SELECT 'hive_inventory_items' AS table_name,
       pg_catalog.count(*) AS row_count,
       pg_catalog.max(updated_at) AS latest_updated_at
FROM public.hive_inventory_items;

SELECT 'hive_warehouses' AS table_name,
       pg_catalog.count(*) AS row_count,
       pg_catalog.max(created_at) AS latest_created_at,
       pg_catalog.max(updated_at) AS latest_updated_at
FROM public.hive_warehouses;

SELECT 'hive_trade_offers' AS table_name,
       pg_catalog.count(*) AS row_count,
       pg_catalog.max(created_at) AS latest_created_at,
       pg_catalog.max(updated_at) AS latest_updated_at
FROM public.hive_trade_offers;

SELECT 'hive_crop_instances' AS table_name,
       pg_catalog.count(*) AS row_count,
       pg_catalog.max(planted_at) AS latest_planted_at,
       pg_catalog.max(watered_at) AS latest_watered_at,
       pg_catalog.max(ready_at) AS latest_ready_at,
       pg_catalog.max(harvested_at) AS latest_harvested_at
FROM public.hive_crop_instances;

SELECT 'hive_simulation_ticks' AS table_name,
       pg_catalog.count(*) AS row_count,
       pg_catalog.max(started_at) AS latest_started_at,
       pg_catalog.max(finished_at) AS latest_finished_at
FROM public.hive_simulation_ticks;

SELECT 'hive_schema_migrations' AS table_name,
       pg_catalog.max(version) AS latest_migration_version
FROM public.hive_schema_migrations;

ROLLBACK;
