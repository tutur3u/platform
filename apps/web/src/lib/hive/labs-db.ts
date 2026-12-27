import postgres, { type Sql } from 'postgres';
import 'server-only';
import type { Json } from '@tuturuuu/types/db';

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

let hiveSql: Sql | null = null;
type PostgresJson = Parameters<Sql['json']>[0];

export function isHiveUuid(value: string) {
  return UUID_REGEX.test(value);
}

export function asHiveJson(value: unknown): PostgresJson {
  return value as PostgresJson;
}

export function getHiveSql() {
  const url = process.env.HIVE_DATABASE_URL;

  if (!url) {
    throw new Error('HIVE_DATABASE_URL is required for Hive product data');
  }

  hiveSql ??= postgres(url, {
    idle_timeout: 20,
    max: 6,
    prepare: false,
  });

  return hiveSql;
}

export function toBase64(value: Buffer | Uint8Array | null | undefined) {
  if (!value) return null;
  return Buffer.from(value).toString('base64');
}

export type HiveServerRow = {
  created_at: string;
  description: string | null;
  enabled: boolean;
  id: string;
  max_players: number;
  name: string;
  ollama_state: Json;
  settings: Json;
  slug: string;
  total_currency: string | number;
};

export type HiveWorldStateRow = {
  crdt_state: Buffer | Uint8Array | null;
  crdt_state_vector: Buffer | Uint8Array | null;
  op_seq: string | number;
  revision: string | number;
  world_data: Json;
};

export type HiveWorldEventRow = {
  actor_user_id: string | null;
  created_at: string;
  event_type: string;
  id: string;
  op_seq: string | number;
  payload: Json;
  research_session_id?: string | null;
  revision: string | number;
  server_id: string;
};

export type HiveNpcRow = {
  backstory: string | null;
  backstory_enabled: boolean | null;
  created_at?: string;
  custom_prompt_enabled: boolean | null;
  id: string;
  memory_enabled: boolean | null;
  model: string;
  name: string;
  position: Json;
  role: string;
  server_id: string;
  settings: Json;
  status?: string;
  system_prompt: string | null;
};

export type HiveMemberRow = {
  created_at: string;
  enabled: boolean;
  id: string;
  notes: string | null;
  user_id: string;
};

export type HiveAccessRequestRow = {
  created_at: string;
  email: string | null;
  id: string;
  note: string | null;
  requested_at: string;
  resolution_note: string | null;
  resolved_at: string | null;
  resolved_by: string | null;
  status: 'approved' | 'pending' | 'rejected';
  updated_at: string;
  user_id: string;
};

export type HiveResearchSessionRow = {
  created_at: string;
  created_by: string | null;
  description: string | null;
  ended_at: string | null;
  id: string;
  metadata: Json;
  name: string;
  server_id: string;
  started_at: string;
  status: 'archived' | 'completed' | 'paused' | 'running';
  updated_at: string;
};

export function mapHiveServer(row: HiveServerRow) {
  return {
    createdAt: row.created_at,
    description: row.description,
    enabled: row.enabled,
    id: row.id,
    maxPlayers: row.max_players,
    name: row.name,
    ollamaState: row.ollama_state ?? {},
    settings: row.settings ?? {},
    slug: row.slug,
    totalCurrency: Number(row.total_currency ?? 0),
  };
}

export function mapHiveEvent(row: HiveWorldEventRow) {
  return {
    actorUserId: row.actor_user_id,
    createdAt: row.created_at,
    eventType: row.event_type,
    id: row.id,
    payload: row.payload ?? {},
    researchSessionId: row.research_session_id ?? null,
    revision: Number(row.revision ?? row.op_seq ?? 0),
    serverId: row.server_id,
  };
}

export function mapHiveNpc(row: HiveNpcRow) {
  return {
    backstory: row.backstory ?? '',
    backstoryEnabled: !!row.backstory_enabled,
    customPromptEnabled: !!row.custom_prompt_enabled,
    id: row.id,
    memoryEnabled: !!row.memory_enabled,
    model: row.model,
    name: row.name,
    position: row.position ?? { x: 0, y: 1, z: 0 },
    role: row.role,
    serverId: row.server_id,
    settings: row.settings ?? {},
    status: row.status ?? 'active',
    systemPrompt: row.system_prompt ?? '',
  };
}

export function mapHiveMember(row: HiveMemberRow) {
  return {
    createdAt: row.created_at,
    enabled: row.enabled,
    id: row.id,
    notes: row.notes,
    userId: row.user_id,
  };
}

export function mapHiveAccessRequest(row: HiveAccessRequestRow) {
  return {
    createdAt: row.created_at,
    email: row.email,
    id: row.id,
    note: row.note,
    requestedAt: row.requested_at,
    resolutionNote: row.resolution_note,
    resolvedAt: row.resolved_at,
    resolvedBy: row.resolved_by,
    status: row.status,
    updatedAt: row.updated_at,
    userId: row.user_id,
  };
}

export function mapHiveResearchSession(row: HiveResearchSessionRow) {
  return {
    createdAt: row.created_at,
    createdBy: row.created_by,
    description: row.description,
    endedAt: row.ended_at,
    id: row.id,
    metadata: row.metadata === undefined ? null : row.metadata,
    name: row.name,
    serverId: row.server_id,
    startedAt: row.started_at,
    status: row.status,
    updatedAt: row.updated_at,
  };
}

export async function getHiveMemberByUserId(userId: string) {
  const sql = getHiveSql();
  const [member] = await sql<HiveMemberRow[]>`
    select id, user_id, enabled, notes, created_at
    from hive_members
    where user_id = ${userId}
    limit 1
  `;
  return member ?? null;
}

export async function getHiveAccessRequestByUserId(userId: string) {
  const sql = getHiveSql();
  const [request] = await sql<HiveAccessRequestRow[]>`
    select id, user_id, email, note, status, requested_at, resolved_at,
      resolved_by, resolution_note, created_at, updated_at
    from hive_access_requests
    where user_id = ${userId}
    limit 1
  `;
  return request ?? null;
}

export async function upsertHiveAccessRequest(input: {
  email?: string | null;
  note?: string | null;
  userId: string;
}) {
  const sql = getHiveSql();
  const [request] = await sql<HiveAccessRequestRow[]>`
    insert into hive_access_requests (
      user_id, email, note, status, requested_at, updated_at
    )
    values (
      ${input.userId},
      ${input.email ?? null},
      ${input.note ?? null},
      'pending',
      now(),
      now()
    )
    on conflict (user_id) do update set
      email = coalesce(excluded.email, hive_access_requests.email),
      note = excluded.note,
      status = 'pending',
      requested_at = case
        when hive_access_requests.status = 'pending'
        then hive_access_requests.requested_at
        else now()
      end,
      resolved_at = null,
      resolved_by = null,
      resolution_note = null,
      updated_at = now()
    returning id, user_id, email, note, status, requested_at, resolved_at,
      resolved_by, resolution_note, created_at, updated_at
  `;
  return request ?? null;
}

export async function listHiveServers(isAdmin: boolean) {
  const sql = getHiveSql();
  return isAdmin
    ? sql<HiveServerRow[]>`
        select id, name, slug, description, enabled, max_players, total_currency,
          settings, ollama_state, created_at
        from hive_servers
        order by created_at asc
      `
    : sql<HiveServerRow[]>`
        select id, name, slug, description, enabled, max_players, total_currency,
          settings, ollama_state, created_at
        from hive_servers
        where enabled = true
        order by created_at asc
      `;
}

export async function getHiveServer(serverId: string) {
  const sql = getHiveSql();
  const [server] = await sql<HiveServerRow[]>`
    select id, name, slug, description, enabled, max_players, total_currency,
      settings, ollama_state, created_at
    from hive_servers
    where id = ${serverId}
    limit 1
  `;
  return server ?? null;
}

export async function getHiveSnapshot(serverId: string) {
  const sql = getHiveSql();
  const [[server], [state], events, npcs, warehouses, crops, inventories] =
    await Promise.all([
      sql<HiveServerRow[]>`
        select id, name, slug, description, enabled, max_players,
          total_currency, settings, ollama_state, created_at
        from hive_servers
        where id = ${serverId}
        limit 1
      `,
      sql<HiveWorldStateRow[]>`
        select op_seq, revision, world_data, crdt_state, crdt_state_vector
        from hive_world_states
        where server_id = ${serverId}
        limit 1
      `,
      sql<HiveWorldEventRow[]>`
        select id, server_id, actor_user_id, op_seq, revision, event_type,
          payload, created_at
        from hive_world_events
        where server_id = ${serverId}
        order by op_seq desc
        limit 100
      `,
      sql<HiveNpcRow[]>`
        select id, server_id, name, role, model, backstory, system_prompt,
          memory_enabled, backstory_enabled, custom_prompt_enabled, position,
          settings, status, created_at
        from hive_npcs
        where server_id = ${serverId}
        order by created_at asc
      `,
      sql`
        select id, name, position, capacity
        from hive_warehouses
        where server_id = ${serverId}
        order by created_at asc
      `,
      sql`
        select id, crop_type, position, growth_stage, max_growth_stage,
          needs_water, health, watered_at, ready_at, harvested_at
        from hive_crop_instances
        where server_id = ${serverId} and harvested_at is null
        order by planted_at asc
      `,
      sql`
        select owner_type, owner_id, item_type, quantity
        from hive_inventory_items
        where server_id = ${serverId}
        order by owner_type, item_type
      `,
    ]);

  return {
    crops,
    events: events.reverse(),
    inventories,
    npcs,
    server: server ?? null,
    state: state ?? null,
    warehouses,
  };
}

export async function listHiveResearchSessions(input: { serverId: string }) {
  const sql = getHiveSql();
  const sessions = await sql<HiveResearchSessionRow[]>`
    select id, server_id, name, description, status, created_by, started_at,
      ended_at, metadata, created_at, updated_at
    from hive_research_sessions
    where server_id = ${input.serverId}
      and status <> 'archived'
    order by
      case when status = 'running' then 0 else 1 end,
      started_at desc
  `;

  return sessions.map(mapHiveResearchSession);
}
