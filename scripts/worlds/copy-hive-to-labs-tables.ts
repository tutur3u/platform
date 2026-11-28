type ColumnType =
  | 'uuid'
  | 'text'
  | 'timestamptz'
  | 'jsonb'
  | 'boolean'
  | 'integer'
  | 'bigint'
  | 'bytea'
  | 'numeric';

export interface CopyTable {
  readonly source: string;
  readonly target: string;
  readonly columns: Readonly<Record<string, ColumnType>>;
  readonly key: string;
  readonly parents: readonly string[];
}

function table(
  name: string,
  key: string,
  parents: readonly string[],
  columns: Record<string, ColumnType>
): CopyTable {
  const source = `hive_${name}`;
  const target = `worlds_labs_${name}`;
  if (
    ![source, target, key, ...parents, ...Object.keys(columns)].every((value) =>
      /^[a-z][a-z0-9_]*$/.test(value)
    ) ||
    columns[key] !== 'uuid'
  ) {
    throw new Error('Invalid Worlds Labs copy specification');
  }
  return Object.freeze({
    source,
    target,
    key,
    parents: Object.freeze(parents),
    columns: Object.freeze(columns),
  });
}

export const COPY_TABLES: readonly CopyTable[] = Object.freeze([
  table('members', 'id', [], {
    id: 'uuid',
    user_id: 'uuid',
    enabled: 'boolean',
    notes: 'text',
    created_at: 'timestamptz',
    updated_at: 'timestamptz',
  }),
  table('access_requests', 'id', [], {
    id: 'uuid',
    user_id: 'uuid',
    email: 'text',
    note: 'text',
    status: 'text',
    requested_at: 'timestamptz',
    resolved_at: 'timestamptz',
    resolved_by: 'uuid',
    resolution_note: 'text',
    created_at: 'timestamptz',
    updated_at: 'timestamptz',
  }),
  table('servers', 'id', [], {
    id: 'uuid',
    name: 'text',
    slug: 'text',
    description: 'text',
    enabled: 'boolean',
    max_players: 'integer',
    created_by: 'uuid',
    total_currency: 'numeric',
    settings: 'jsonb',
    ollama_state: 'jsonb',
    created_at: 'timestamptz',
    updated_at: 'timestamptz',
  }),
  table('world_states', 'server_id', ['worlds_labs_servers'], {
    server_id: 'uuid',
    op_seq: 'bigint',
    world_data: 'jsonb',
    crdt_state: 'bytea',
    crdt_state_vector: 'bytea',
    updated_by: 'uuid',
    updated_at: 'timestamptz',
  }),
  table('research_sessions', 'id', ['worlds_labs_servers'], {
    id: 'uuid',
    server_id: 'uuid',
    name: 'text',
    description: 'text',
    status: 'text',
    created_by: 'uuid',
    started_at: 'timestamptz',
    ended_at: 'timestamptz',
    metadata: 'jsonb',
    created_at: 'timestamptz',
    updated_at: 'timestamptz',
  }),
  table(
    'world_events',
    'id',
    ['worlds_labs_servers', 'worlds_labs_research_sessions'],
    {
      id: 'uuid',
      server_id: 'uuid',
      actor_user_id: 'uuid',
      op_seq: 'bigint',
      event_type: 'text',
      payload: 'jsonb',
      world_data: 'jsonb',
      created_at: 'timestamptz',
      research_session_id: 'uuid',
    }
  ),
  table(
    'research_session_events',
    'id',
    ['worlds_labs_servers', 'worlds_labs_research_sessions'],
    {
      id: 'uuid',
      session_id: 'uuid',
      server_id: 'uuid',
      actor_user_id: 'uuid',
      event_kind: 'text',
      source_type: 'text',
      source_id: 'uuid',
      payload: 'jsonb',
      created_at: 'timestamptz',
    }
  ),
  table('crdt_updates', 'id', ['worlds_labs_servers'], {
    id: 'uuid',
    server_id: 'uuid',
    actor_user_id: 'uuid',
    op_seq: 'bigint',
    update_data: 'bytea',
    state_vector: 'bytea',
    update_size: 'integer',
    created_at: 'timestamptz',
  }),
  table('npcs', 'id', ['worlds_labs_servers'], {
    id: 'uuid',
    server_id: 'uuid',
    created_by: 'uuid',
    name: 'text',
    role: 'text',
    model: 'text',
    backstory: 'text',
    system_prompt: 'text',
    memory_enabled: 'boolean',
    backstory_enabled: 'boolean',
    custom_prompt_enabled: 'boolean',
    position: 'jsonb',
    settings: 'jsonb',
    status: 'text',
    eliminated_at: 'timestamptz',
    created_at: 'timestamptz',
    updated_at: 'timestamptz',
  }),
  table('npc_needs', 'npc_id', ['worlds_labs_npcs'], {
    npc_id: 'uuid',
    hunger: 'integer',
    energy: 'integer',
    morale: 'integer',
    updated_at: 'timestamptz',
  }),
  table('npc_wallets', 'npc_id', ['worlds_labs_npcs'], {
    npc_id: 'uuid',
    balance: 'numeric',
    updated_at: 'timestamptz',
  }),
  table(
    'npc_runs',
    'id',
    [
      'worlds_labs_servers',
      'worlds_labs_research_sessions',
      'worlds_labs_npcs',
    ],
    {
      id: 'uuid',
      server_id: 'uuid',
      npc_id: 'uuid',
      research_session_id: 'uuid',
      actor_user_id: 'uuid',
      prompt_mode: 'text',
      input_context: 'jsonb',
      output_decision: 'jsonb',
      llm_provider: 'text',
      llm_model: 'text',
      llm_cost: 'numeric',
      created_at: 'timestamptz',
    }
  ),
  table(
    'npc_memories',
    'id',
    ['worlds_labs_servers', 'worlds_labs_npcs', 'worlds_labs_npc_runs'],
    {
      id: 'uuid',
      server_id: 'uuid',
      npc_id: 'uuid',
      source_run_id: 'uuid',
      created_by: 'uuid',
      content: 'text',
      importance: 'integer',
      enabled: 'boolean',
      created_at: 'timestamptz',
    }
  ),
  table('ledger_entries', 'id', ['worlds_labs_servers', 'worlds_labs_npcs'], {
    id: 'uuid',
    server_id: 'uuid',
    actor_npc_id: 'uuid',
    counterparty_npc_id: 'uuid',
    amount: 'numeric',
    reason: 'text',
    metadata: 'jsonb',
    created_at: 'timestamptz',
  }),
  table('warehouses', 'id', ['worlds_labs_servers'], {
    id: 'uuid',
    server_id: 'uuid',
    name: 'text',
    position: 'jsonb',
    capacity: 'integer',
    created_at: 'timestamptz',
    updated_at: 'timestamptz',
  }),
  table(
    'inventory_items',
    'id',
    ['worlds_labs_servers', 'worlds_labs_npcs', 'worlds_labs_warehouses'],
    {
      id: 'uuid',
      server_id: 'uuid',
      owner_type: 'text',
      owner_id: 'uuid',
      item_type: 'text',
      quantity: 'integer',
      metadata: 'jsonb',
      updated_at: 'timestamptz',
    }
  ),
  table('trade_offers', 'id', ['worlds_labs_servers', 'worlds_labs_npcs'], {
    id: 'uuid',
    server_id: 'uuid',
    from_npc_id: 'uuid',
    to_npc_id: 'uuid',
    offered_items: 'jsonb',
    requested_items: 'jsonb',
    offered_currency: 'numeric',
    requested_currency: 'numeric',
    status: 'text',
    expires_at: 'timestamptz',
    created_at: 'timestamptz',
    updated_at: 'timestamptz',
  }),
  table('crop_instances', 'id', ['worlds_labs_servers', 'worlds_labs_npcs'], {
    id: 'uuid',
    server_id: 'uuid',
    crop_type: 'text',
    position: 'jsonb',
    growth_stage: 'integer',
    max_growth_stage: 'integer',
    watered_at: 'timestamptz',
    needs_water: 'boolean',
    health: 'integer',
    planted_by_npc_id: 'uuid',
    planted_at: 'timestamptz',
    ready_at: 'timestamptz',
    harvested_at: 'timestamptz',
    metadata: 'jsonb',
  }),
  table(
    'simulation_ticks',
    'id',
    ['worlds_labs_servers', 'worlds_labs_research_sessions'],
    {
      id: 'uuid',
      server_id: 'uuid',
      research_session_id: 'uuid',
      started_at: 'timestamptz',
      finished_at: 'timestamptz',
      status: 'text',
      actions_count: 'integer',
      llm_spend: 'numeric',
      summary: 'jsonb',
      error: 'text',
    }
  ),
]);
