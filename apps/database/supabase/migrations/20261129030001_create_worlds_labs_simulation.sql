begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

create table private.worlds_labs_npcs (
  id uuid primary key default gen_random_uuid(),
  server_id uuid not null references private.worlds_labs_servers(id) on delete cascade,
  created_by uuid references auth.users (id) on delete set null,
  name text not null,
  role text not null default 'resident',
  model text not null default 'gemini-2.5-flash-lite',
  backstory text not null default '',
  system_prompt text not null default '',
  memory_enabled boolean not null default true,
  backstory_enabled boolean not null default true,
  custom_prompt_enabled boolean not null default false,
  position jsonb not null default '{"x": 0, "y": 1, "z": 0}'::jsonb,
  settings jsonb not null default '{}'::jsonb,
  status text not null default 'active' check (status in ('active', 'eliminated')),
  eliminated_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (server_id, id)
);

create table private.worlds_labs_npc_needs (
  npc_id uuid primary key references private.worlds_labs_npcs(id) on delete cascade,
  hunger integer not null default 60 check (hunger between 0 and 100),
  energy integer not null default 70 check (energy between 0 and 100),
  morale integer not null default 70 check (morale between 0 and 100),
  updated_at timestamptz not null default now()
);

create table private.worlds_labs_npc_wallets (
  npc_id uuid primary key references private.worlds_labs_npcs(id) on delete cascade,
  balance numeric(18, 2) not null default 100 check (balance >= 0),
  updated_at timestamptz not null default now()
);

create table private.worlds_labs_npc_runs (
  id uuid primary key default gen_random_uuid(),
  server_id uuid not null references private.worlds_labs_servers(id) on delete cascade,
  npc_id uuid not null,
  research_session_id uuid,
  actor_user_id uuid references auth.users (id) on delete set null,
  prompt_mode text not null default 'enhanced',
  input_context jsonb not null default '{}'::jsonb,
  output_decision jsonb not null default '{}'::jsonb,
  llm_provider text not null default 'disabled',
  llm_model text,
  llm_cost numeric(18, 4) not null default 0,
  created_at timestamptz not null default now(),
  foreign key (server_id, research_session_id)
    references private.worlds_labs_research_sessions (server_id, id) on delete set null (research_session_id),
  foreign key (server_id, npc_id)
    references private.worlds_labs_npcs (server_id, id) on delete cascade,
  unique (server_id, id)
);

create table private.worlds_labs_npc_memories (
  id uuid primary key default gen_random_uuid(),
  server_id uuid not null references private.worlds_labs_servers(id) on delete cascade,
  npc_id uuid not null,
  source_run_id uuid,
  created_by uuid references auth.users (id) on delete set null,
  content text not null,
  importance integer not null default 1 check (importance between 1 and 5),
  enabled boolean not null default true,
  created_at timestamptz not null default now(),
  foreign key (server_id, npc_id)
    references private.worlds_labs_npcs (server_id, id) on delete cascade,
  foreign key (server_id, source_run_id)
    references private.worlds_labs_npc_runs (server_id, id) on delete set null (source_run_id)
);

create table private.worlds_labs_ledger_entries (
  id uuid primary key default gen_random_uuid(),
  server_id uuid not null references private.worlds_labs_servers(id) on delete cascade,
  actor_npc_id uuid,
  counterparty_npc_id uuid,
  amount numeric(18, 2) not null,
  reason text not null,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  foreign key (server_id, actor_npc_id)
    references private.worlds_labs_npcs (server_id, id) on delete set null (actor_npc_id),
  foreign key (server_id, counterparty_npc_id)
    references private.worlds_labs_npcs (server_id, id) on delete set null (counterparty_npc_id)
);

create table private.worlds_labs_warehouses (
  id uuid primary key default gen_random_uuid(),
  server_id uuid not null references private.worlds_labs_servers(id) on delete cascade,
  name text not null,
  position jsonb not null default '{"x": 0, "y": 1, "z": 0}'::jsonb,
  capacity integer not null default 500 check (capacity > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (server_id, id)
);

create table private.worlds_labs_inventory_items (
  id uuid primary key default gen_random_uuid(),
  server_id uuid not null references private.worlds_labs_servers(id) on delete cascade,
  owner_type text not null check (owner_type in ('npc', 'warehouse')),
  owner_id uuid not null,
  npc_owner_id uuid generated always as (case when owner_type = 'npc' then owner_id end) stored,
  warehouse_owner_id uuid generated always as (case when owner_type = 'warehouse' then owner_id end) stored,
  item_type text not null,
  quantity integer not null check (quantity > 0),
  metadata jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  unique (server_id, owner_type, owner_id, item_type),
  foreign key (server_id, npc_owner_id)
    references private.worlds_labs_npcs (server_id, id) on delete cascade,
  foreign key (server_id, warehouse_owner_id)
    references private.worlds_labs_warehouses (server_id, id) on delete cascade
);

create table private.worlds_labs_trade_offers (
  id uuid primary key default gen_random_uuid(),
  server_id uuid not null references private.worlds_labs_servers(id) on delete cascade,
  from_npc_id uuid not null,
  to_npc_id uuid,
  offered_items jsonb not null default '[]'::jsonb,
  requested_items jsonb not null default '[]'::jsonb,
  offered_currency numeric(18, 2) not null default 0 check (offered_currency >= 0),
  requested_currency numeric(18, 2) not null default 0 check (requested_currency >= 0),
  status text not null default 'open' check (status in ('open', 'accepted', 'rejected', 'cancelled')),
  expires_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (server_id, from_npc_id)
    references private.worlds_labs_npcs (server_id, id) on delete cascade,
  foreign key (server_id, to_npc_id)
    references private.worlds_labs_npcs (server_id, id) on delete cascade
);

create table private.worlds_labs_crop_instances (
  id uuid primary key default gen_random_uuid(),
  server_id uuid not null references private.worlds_labs_servers(id) on delete cascade,
  crop_type text not null default 'turnip',
  position jsonb not null,
  growth_stage integer not null default 0,
  max_growth_stage integer not null default 4,
  watered_at timestamptz,
  needs_water boolean not null default true,
  health integer not null default 100 check (health between 0 and 100),
  planted_by_npc_id uuid,
  planted_at timestamptz not null default now(),
  ready_at timestamptz,
  harvested_at timestamptz,
  metadata jsonb not null default '{}'::jsonb,
  foreign key (server_id, planted_by_npc_id)
    references private.worlds_labs_npcs (server_id, id) on delete set null (planted_by_npc_id)
);

create table private.worlds_labs_simulation_ticks (
  id uuid primary key default gen_random_uuid(),
  server_id uuid references private.worlds_labs_servers(id) on delete cascade,
  research_session_id uuid,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  status text not null default 'running' check (status in ('running', 'completed', 'skipped', 'failed', 'stopped')),
  actions_count integer not null default 0 check (actions_count >= 0),
  llm_spend numeric(18, 4) not null default 0 check (llm_spend >= 0),
  summary jsonb not null default '{}'::jsonb,
  error text,
  foreign key (server_id, research_session_id)
    references private.worlds_labs_research_sessions (server_id, id) on delete set null (research_session_id),
  tick_window_id text check (tick_window_id ~ '^[A-Za-z0-9_-]{1,128}$'),
  check (server_id is not null or (tick_window_id is not null and research_session_id is null))
);

create index worlds_labs_npcs_server_idx on private.worlds_labs_npcs(server_id, created_at);

create index worlds_labs_npc_memories_npc_idx
  on private.worlds_labs_npc_memories(npc_id, enabled, importance desc);

create index worlds_labs_npc_runs_research_session_created_idx
  on private.worlds_labs_npc_runs(research_session_id, created_at desc)
  where research_session_id is not null;

create index worlds_labs_ledger_entries_server_idx
  on private.worlds_labs_ledger_entries(server_id, created_at desc);

create index worlds_labs_crop_instances_server_idx
  on private.worlds_labs_crop_instances(server_id, harvested_at, planted_at);

create index worlds_labs_simulation_ticks_research_session_started_idx
  on private.worlds_labs_simulation_ticks(research_session_id, started_at desc)
  where research_session_id is not null;

-- A null server claims the entire cron window. Legacy ticks have no window ID.
create unique index worlds_labs_simulation_ticks_window_claim_idx
  on private.worlds_labs_simulation_ticks (server_id, tick_window_id) nulls not distinct
  where tick_window_id is not null;

create index worlds_labs_trade_offers_from_npc_idx
  on private.worlds_labs_trade_offers (server_id, from_npc_id);

create index worlds_labs_trade_offers_to_npc_idx
  on private.worlds_labs_trade_offers (server_id, to_npc_id)
  where to_npc_id is not null;

create index worlds_labs_npcs_created_by_idx
  on private.worlds_labs_npcs (created_by) where created_by is not null;

create index worlds_labs_npc_memories_created_by_idx
  on private.worlds_labs_npc_memories (created_by) where created_by is not null;

create index worlds_labs_npc_runs_actor_user_id_idx
  on private.worlds_labs_npc_runs (actor_user_id) where actor_user_id is not null;

create index worlds_labs_simulation_ticks_server_started_idx
  on private.worlds_labs_simulation_ticks (server_id, started_at desc)
  where server_id is not null;

create index worlds_labs_simulation_ticks_running_window_idx
  on private.worlds_labs_simulation_ticks (tick_window_id, started_at)
  where status = 'running' and tick_window_id is not null;

create index worlds_labs_npc_runs_server_created_idx
  on private.worlds_labs_npc_runs (server_id, created_at desc);

create index worlds_labs_npc_runs_npc_created_idx
  on private.worlds_labs_npc_runs (npc_id, created_at desc);

create index worlds_labs_npc_memories_source_run_idx
  on private.worlds_labs_npc_memories (server_id, source_run_id)
  where source_run_id is not null;

create index worlds_labs_inventory_items_npc_owner_idx
  on private.worlds_labs_inventory_items (server_id, npc_owner_id)
  where npc_owner_id is not null;

create index worlds_labs_inventory_items_warehouse_owner_idx
  on private.worlds_labs_inventory_items (server_id, warehouse_owner_id)
  where warehouse_owner_id is not null;

alter table private.worlds_labs_npcs enable row level security;
alter table private.worlds_labs_npcs force row level security;
alter table private.worlds_labs_npc_needs enable row level security;
alter table private.worlds_labs_npc_needs force row level security;
alter table private.worlds_labs_npc_wallets enable row level security;
alter table private.worlds_labs_npc_wallets force row level security;
alter table private.worlds_labs_npc_memories enable row level security;
alter table private.worlds_labs_npc_memories force row level security;
alter table private.worlds_labs_npc_runs enable row level security;
alter table private.worlds_labs_npc_runs force row level security;
alter table private.worlds_labs_ledger_entries enable row level security;
alter table private.worlds_labs_ledger_entries force row level security;
alter table private.worlds_labs_inventory_items enable row level security;
alter table private.worlds_labs_inventory_items force row level security;
alter table private.worlds_labs_warehouses enable row level security;
alter table private.worlds_labs_warehouses force row level security;
alter table private.worlds_labs_trade_offers enable row level security;
alter table private.worlds_labs_trade_offers force row level security;
alter table private.worlds_labs_crop_instances enable row level security;
alter table private.worlds_labs_crop_instances force row level security;
alter table private.worlds_labs_simulation_ticks enable row level security;
alter table private.worlds_labs_simulation_ticks force row level security;

revoke all on table
  private.worlds_labs_npcs,
  private.worlds_labs_npc_needs,
  private.worlds_labs_npc_wallets,
  private.worlds_labs_npc_memories,
  private.worlds_labs_npc_runs,
  private.worlds_labs_ledger_entries,
  private.worlds_labs_inventory_items,
  private.worlds_labs_warehouses,
  private.worlds_labs_trade_offers,
  private.worlds_labs_crop_instances,
  private.worlds_labs_simulation_ticks
from public, anon, authenticated, authenticator, service_role;

grant select, insert, update, delete on table
  private.worlds_labs_npcs,
  private.worlds_labs_npc_needs,
  private.worlds_labs_npc_wallets,
  private.worlds_labs_npc_memories,
  private.worlds_labs_npc_runs,
  private.worlds_labs_ledger_entries,
  private.worlds_labs_inventory_items,
  private.worlds_labs_warehouses,
  private.worlds_labs_trade_offers,
  private.worlds_labs_crop_instances,
  private.worlds_labs_simulation_ticks
to service_role;

commit;
