begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

create table private.worlds_labs_members (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique references auth.users (id) on delete cascade,
  enabled boolean not null default true,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table private.worlds_labs_access_requests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique references auth.users (id) on delete cascade,
  email text,
  note text,
  status text not null default 'pending'
    check (status in ('pending', 'approved', 'rejected')),
  requested_at timestamptz not null default now(),
  resolved_at timestamptz,
  resolved_by uuid references auth.users (id) on delete set null,
  resolution_note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table private.worlds_labs_servers (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  slug text not null unique,
  description text,
  enabled boolean not null default true,
  max_players integer not null default 32 check (max_players between 1 and 256),
  created_by uuid references auth.users (id) on delete set null,
  total_currency numeric(18, 2) not null default 10000 check (total_currency >= 0),
  settings jsonb not null default '{
    "autonomousNpcEnabled": false,
    "cronEnabled": false,
    "llmProvider": "disabled",
    "maxLlmSpendPerTick": 0,
    "maxTickBudget": 50,
    "ollamaEnabled": false,
    "ollamaKeepAlive": "5m",
    "ollamaModel": "gemma4",
    "simulationCronEnabled": false,
    "tickIntervalSeconds": 300
  }'::jsonb,
  ollama_state jsonb not null default '{"loaded": false, "model": "gemma4"}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table private.worlds_labs_world_states (
  server_id uuid primary key references private.worlds_labs_servers(id) on delete cascade,
  op_seq bigint not null default 0,
  revision bigint generated always as (op_seq) stored,
  world_data jsonb not null default '{"blocks": [], "objects": []}'::jsonb,
  crdt_state bytea,
  crdt_state_vector bytea,
  updated_by uuid references auth.users (id) on delete set null,
  updated_at timestamptz not null default now()
);

create table private.worlds_labs_research_sessions (
  id uuid primary key default gen_random_uuid(),
  server_id uuid not null references private.worlds_labs_servers(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 160),
  description text,
  status text not null default 'running'
    check (status in ('running', 'paused', 'completed', 'archived')),
  created_by uuid references auth.users (id) on delete set null,
  started_at timestamptz not null default now(),
  ended_at timestamptz,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (server_id, id)
);

create table private.worlds_labs_world_events (
  id uuid primary key default gen_random_uuid(),
  server_id uuid not null references private.worlds_labs_servers(id) on delete cascade,
  actor_user_id uuid references auth.users (id) on delete set null,
  op_seq bigint not null,
  revision bigint generated always as (op_seq) stored,
  event_type text not null,
  payload jsonb not null default '{}'::jsonb,
  world_data jsonb,
  created_at timestamptz not null default now(),
  unique (server_id, op_seq),
  research_session_id uuid,
  foreign key (server_id, research_session_id)
    references private.worlds_labs_research_sessions (server_id, id) on delete set null (research_session_id)
);

create table private.worlds_labs_research_session_events (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null,
  server_id uuid not null references private.worlds_labs_servers(id) on delete cascade,
  actor_user_id uuid references auth.users (id) on delete set null,
  event_kind text not null,
  source_type text not null default 'system',
  source_id uuid,
  payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  foreign key (server_id, session_id)
    references private.worlds_labs_research_sessions (server_id, id) on delete cascade
);

create table private.worlds_labs_crdt_updates (
  id uuid primary key default gen_random_uuid(),
  server_id uuid not null references private.worlds_labs_servers(id) on delete cascade,
  actor_user_id uuid references auth.users (id) on delete set null,
  op_seq bigint not null,
  update_data bytea not null,
  state_vector bytea,
  update_size integer not null check (update_size = octet_length(update_data)),
  created_at timestamptz not null default now()
);

create table private.worlds_labs_stop_fences (
  id uuid primary key default gen_random_uuid(),
  server_id uuid unique nulls not distinct
    references private.worlds_labs_servers (id) on delete cascade,
  stopped boolean not null default true,
  updated_at timestamptz not null default now()
);

create table private.worlds_labs_migration_cursors (
  source_table text primary key check (source_table ~ '^hive_[a-z_]+$'),
  last_copied_key jsonb,
  rows_copied bigint not null default 0 check (rows_copied >= 0),
  completed_at timestamptz,
  updated_at timestamptz not null default now()
);

create index worlds_labs_access_requests_status_requested_idx
  on private.worlds_labs_access_requests (status, requested_at desc);

create index worlds_labs_world_events_server_op_seq_idx
  on private.worlds_labs_world_events(server_id, op_seq desc);

create unique index worlds_labs_research_sessions_one_running_idx
  on private.worlds_labs_research_sessions(server_id)
  where status = 'running';

create index worlds_labs_research_sessions_server_created_idx
  on private.worlds_labs_research_sessions(server_id, created_at desc);

create index worlds_labs_research_session_events_session_created_idx
  on private.worlds_labs_research_session_events(session_id, created_at desc);

create index worlds_labs_research_session_events_server_created_idx
  on private.worlds_labs_research_session_events(server_id, created_at desc);

create index worlds_labs_crdt_updates_server_op_seq_idx
  on private.worlds_labs_crdt_updates(server_id, op_seq);

create index worlds_labs_world_events_research_session_created_idx
  on private.worlds_labs_world_events(research_session_id, created_at desc)
  where research_session_id is not null;

-- The global fence starts closed. Each server also requires its own open fence.
insert into private.worlds_labs_stop_fences (server_id) values (null);

grant usage on schema private to service_role;

create index worlds_labs_access_requests_resolved_by_idx
  on private.worlds_labs_access_requests (resolved_by) where resolved_by is not null;

create index worlds_labs_servers_created_by_idx
  on private.worlds_labs_servers (created_by) where created_by is not null;

create index worlds_labs_world_states_updated_by_idx
  on private.worlds_labs_world_states (updated_by) where updated_by is not null;

create index worlds_labs_research_sessions_created_by_idx
  on private.worlds_labs_research_sessions (created_by) where created_by is not null;

create index worlds_labs_world_events_actor_user_id_idx
  on private.worlds_labs_world_events (actor_user_id) where actor_user_id is not null;

create index worlds_labs_research_session_events_actor_user_id_idx
  on private.worlds_labs_research_session_events (actor_user_id) where actor_user_id is not null;

create index worlds_labs_crdt_updates_actor_user_id_idx
  on private.worlds_labs_crdt_updates (actor_user_id) where actor_user_id is not null;

alter table private.worlds_labs_members enable row level security;
alter table private.worlds_labs_members force row level security;
alter table private.worlds_labs_access_requests enable row level security;
alter table private.worlds_labs_access_requests force row level security;
alter table private.worlds_labs_servers enable row level security;
alter table private.worlds_labs_servers force row level security;
alter table private.worlds_labs_world_states enable row level security;
alter table private.worlds_labs_world_states force row level security;
alter table private.worlds_labs_research_sessions enable row level security;
alter table private.worlds_labs_research_sessions force row level security;
alter table private.worlds_labs_world_events enable row level security;
alter table private.worlds_labs_world_events force row level security;
alter table private.worlds_labs_research_session_events enable row level security;
alter table private.worlds_labs_research_session_events force row level security;
alter table private.worlds_labs_crdt_updates enable row level security;
alter table private.worlds_labs_crdt_updates force row level security;
alter table private.worlds_labs_stop_fences enable row level security;
alter table private.worlds_labs_stop_fences force row level security;
alter table private.worlds_labs_migration_cursors enable row level security;
alter table private.worlds_labs_migration_cursors force row level security;

revoke all on table
  private.worlds_labs_members,
  private.worlds_labs_access_requests,
  private.worlds_labs_servers,
  private.worlds_labs_world_states,
  private.worlds_labs_research_sessions,
  private.worlds_labs_world_events,
  private.worlds_labs_research_session_events,
  private.worlds_labs_crdt_updates,
  private.worlds_labs_stop_fences,
  private.worlds_labs_migration_cursors
from public, anon, authenticated, authenticator, service_role;

grant select, insert, update, delete on table
  private.worlds_labs_members,
  private.worlds_labs_access_requests,
  private.worlds_labs_servers,
  private.worlds_labs_world_states,
  private.worlds_labs_research_sessions,
  private.worlds_labs_world_events,
  private.worlds_labs_research_session_events,
  private.worlds_labs_crdt_updates,
  private.worlds_labs_stop_fences,
  private.worlds_labs_migration_cursors
to service_role;

commit;
