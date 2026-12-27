import { createAdminClient } from '@tuturuuu/supabase/next/server';
import type { Json } from '@tuturuuu/types/db';
import 'server-only';

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

const EVENT_LIMIT = 100;
// The REST layer returns at most `max_rows` rows per request.
const PAGE_SIZE = 1000;
const MAX_PAGES = 20;

export function isHiveUuid(value: string) {
  return UUID_REGEX.test(value);
}

// The `worlds_labs_*` tables are not part of the generated database types.
async function labsDb() {
  const sbAdmin = await createAdminClient({ noCookie: true });
  return (sbAdmin as any).schema('private');
}

async function read<T>(
  query: PromiseLike<{ data: unknown; error: { message: string } | null }>
): Promise<T> {
  const { data, error } = await query;
  if (error) throw new Error(`Labs query failed: ${error.message}`);
  return data as T;
}

/** Reads every row of an ordered query, failing instead of truncating. */
async function readAll<T>(
  query: () => {
    range: (
      from: number,
      to: number
    ) => PromiseLike<{ data: unknown; error: { message: string } | null }>;
  }
) {
  const rows: T[] = [];
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const from = page * PAGE_SIZE;
    const next = await read<T[]>(query().range(from, from + PAGE_SIZE - 1));
    rows.push(...next);
    if (next.length < PAGE_SIZE) return rows;
  }
  throw new Error('Labs query returned too many rows');
}

/** The REST layer returns `bytea` columns as `\\x`-prefixed hex text. */
export function toBase64(value: string | null | undefined) {
  if (!value) return null;
  return Buffer.from(value.replace(/^\\x/u, ''), 'hex').toString('base64');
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
  crdt_state: string | null;
  crdt_state_vector: string | null;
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

const MEMBER_COLUMNS = 'id, user_id, enabled, notes, created_at';
const REQUEST_COLUMNS =
  'id, user_id, email, note, status, requested_at, resolved_at, resolved_by, resolution_note, created_at, updated_at';
const SERVER_COLUMNS =
  'id, name, slug, description, enabled, max_players, total_currency, settings, ollama_state, created_at';

export async function getHiveMemberByUserId(userId: string) {
  const db = await labsDb();
  return read<HiveMemberRow | null>(
    db
      .from('worlds_labs_members')
      .select(MEMBER_COLUMNS)
      .eq('user_id', userId)
      .maybeSingle()
  );
}

export async function getHiveAccessRequestByUserId(userId: string) {
  const db = await labsDb();
  return read<HiveAccessRequestRow | null>(
    db
      .from('worlds_labs_access_requests')
      .select(REQUEST_COLUMNS)
      .eq('user_id', userId)
      .maybeSingle()
  );
}

export async function upsertHiveAccessRequest(input: {
  email?: string | null;
  note?: string | null;
  userId: string;
}) {
  const current = await getHiveAccessRequestByUserId(input.userId);
  const db = await labsDb();
  const now = new Date().toISOString();

  return read<HiveAccessRequestRow | null>(
    db
      .from('worlds_labs_access_requests')
      .upsert(
        {
          email: input.email ?? current?.email ?? null,
          note: input.note ?? null,
          requested_at:
            current?.status === 'pending' ? current.requested_at : now,
          resolution_note: null,
          resolved_at: null,
          resolved_by: null,
          status: 'pending',
          updated_at: now,
          user_id: input.userId,
        },
        { onConflict: 'user_id' }
      )
      .select(REQUEST_COLUMNS)
      .maybeSingle()
  );
}

export async function listHiveServers(isAdmin: boolean) {
  const db = await labsDb();
  return readAll<HiveServerRow>(() => {
    const query = db.from('worlds_labs_servers').select(SERVER_COLUMNS);
    return (isAdmin ? query : query.eq('enabled', true))
      .order('created_at')
      .order('id');
  });
}

export async function getHiveServer(serverId: string) {
  const db = await labsDb();
  return read<HiveServerRow | null>(
    db
      .from('worlds_labs_servers')
      .select(SERVER_COLUMNS)
      .eq('id', serverId)
      .maybeSingle()
  );
}

export async function getHiveSnapshot(serverId: string) {
  const db = await labsDb();
  const forServer = (table: string, columns: string) =>
    db.from(table).select(columns).eq('server_id', serverId);

  const [server, state, events, npcs, warehouses, crops, inventories] =
    await Promise.all([
      getHiveServer(serverId),
      read<HiveWorldStateRow | null>(
        forServer(
          'worlds_labs_world_states',
          'op_seq, revision, world_data, crdt_state, crdt_state_vector'
        ).maybeSingle()
      ),
      read<HiveWorldEventRow[]>(
        forServer(
          'worlds_labs_world_events',
          'id, server_id, actor_user_id, op_seq, revision, event_type, payload, research_session_id, created_at'
        )
          .order('op_seq', { ascending: false })
          .limit(EVENT_LIMIT)
      ),
      readAll<HiveNpcRow>(() =>
        forServer(
          'worlds_labs_npcs',
          'id, server_id, name, role, model, backstory, system_prompt, memory_enabled, backstory_enabled, custom_prompt_enabled, position, settings, status, created_at'
        )
          .order('created_at')
          .order('id')
      ),
      readAll<unknown>(() =>
        forServer('worlds_labs_warehouses', 'id, name, position, capacity')
          .order('created_at')
          .order('id')
      ),
      readAll<unknown>(() =>
        forServer(
          'worlds_labs_crop_instances',
          'id, crop_type, position, growth_stage, max_growth_stage, needs_water, health, watered_at, ready_at, harvested_at'
        )
          .is('harvested_at', null)
          .order('planted_at')
          .order('id')
      ),
      readAll<unknown>(() =>
        forServer(
          'worlds_labs_inventory_items',
          'owner_type, owner_id, item_type, quantity'
        )
          .order('owner_type')
          .order('item_type')
          .order('id')
      ),
    ]);

  return {
    crops,
    events: events.reverse(),
    inventories,
    npcs,
    server,
    state,
    warehouses,
  };
}

export async function listHiveResearchSessions(input: { serverId: string }) {
  const db = await labsDb();
  const sessions = await readAll<HiveResearchSessionRow>(() =>
    db
      .from('worlds_labs_research_sessions')
      .select(
        'id, server_id, name, description, status, created_by, started_at, ended_at, metadata, created_at, updated_at'
      )
      .eq('server_id', input.serverId)
      .neq('status', 'archived')
      .order('started_at', { ascending: false })
      .order('id')
  );

  // The running session leads; the rest stay newest first.
  return sessions
    .sort(
      (a, b) => Number(b.status === 'running') - Number(a.status === 'running')
    )
    .map(mapHiveResearchSession);
}
