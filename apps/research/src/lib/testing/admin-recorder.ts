/**
 * Test-only recording database for the SR-2 / SR-6 admin boundary. Every
 * query the access lookups issue is written down as one line (table, select
 * list, filters, modifiers, or RPC with its arguments); rows are filtered by
 * the query's own filters and projected to its select list, so a lookup
 * that forgets a filter or selects `*` returns, and is caught returning,
 * rows it must never see.
 */

export interface DbState {
  queries: string[];
  returned: string[];
  violations: string[];
}

export const ROWS = {
  ACTOR: '11111111-1111-4111-8111-111111111111',
  OTHER_MEMBER: '55555555-5555-4555-8555-555555555555',
  CREATOR: '44444444-4444-4444-8444-444444444444',
  WS: '00000000-0000-0000-0000-000000000000',
  ACTOR_PERSONAL: '66666666-6666-4666-8666-666666666666',
  OTHER_PERSONAL: '77777777-7777-4777-8777-777777777777',
  UNRELATED_SECRET: `unrelated-secret-${'7c'.repeat(12)}`,
} as const;

const {
  ACTOR,
  OTHER_MEMBER,
  CREATOR,
  WS,
  ACTOR_PERSONAL,
  OTHER_PERSONAL,
  UNRELATED_SECRET,
} = ROWS;
type Row = Record<string, unknown>;

const MEMBERS: Row[] = [
  { ws_id: WS, user_id: ACTOR, type: 'MEMBER', created_at: '2026-01-01' },
  {
    ws_id: WS,
    user_id: OTHER_MEMBER,
    type: 'MEMBER',
    created_at: '2026-01-02',
  },
  // Personal workspaces sort after WS so the landing order stays WS first.
  {
    ws_id: ACTOR_PERSONAL,
    user_id: ACTOR,
    type: 'MEMBER',
    created_at: '2026-02-01',
  },
  {
    ws_id: OTHER_PERSONAL,
    user_id: OTHER_MEMBER,
    type: 'MEMBER',
    created_at: '2026-02-02',
  },
];
const TABLES: Record<string, Row[]> = {
  workspaces: [
    {
      id: WS,
      handle: 'labs',
      name: 'Labs',
      personal: false,
      creator_id: CREATOR,
    },
    // The other member's personal workspace comes first, so a personal
    // lookup without the actor filter returns it.
    {
      id: OTHER_PERSONAL,
      handle: null,
      name: 'Other',
      personal: true,
      creator_id: OTHER_MEMBER,
    },
    {
      id: ACTOR_PERSONAL,
      handle: null,
      name: 'Mine',
      personal: true,
      creator_id: ACTOR,
    },
  ],
  workspace_members: MEMBERS,
  workspace_secrets: [
    {
      ws_id: WS,
      name: 'research_app',
      value: 'true',
      created_at: '2026-01-01',
    },
    {
      ws_id: WS,
      name: 'OPENAI_API_KEY',
      value: UNRELATED_SECRET,
      created_at: '2026-01-03',
    },
  ],
  workspace_default_permissions: [],
};
const RPCS: Record<string, unknown> = {
  'private.workspace_active_role_permissions': ['manage_workspace_settings'],
};

/** Top-level comma split of a PostgREST select list. */
function columns(select: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let current = '';
  for (const char of select) {
    if (char === '(') depth += 1;
    if (char === ')') depth -= 1;
    if (char === ',' && depth === 0) {
      out.push(current.trim());
      current = '';
    } else current += char;
  }
  if (current.trim()) out.push(current.trim());
  return out;
}

function project(
  table: string,
  row: Row,
  select: string,
  memberFilter?: unknown
) {
  const out: Row = {};
  for (const column of columns(select)) {
    if (column === '*') {
      Object.assign(out, row);
      continue;
    }
    const embed = /^workspace_members!inner\(([^)]*)\)$/u.exec(column);
    if (embed && table === 'workspaces') {
      if (embed[1])
        out.workspace_members = MEMBERS.filter(
          (member) =>
            member.ws_id === row.id &&
            (memberFilter === undefined || member.user_id === memberFilter)
        ).map((member) => ({ user_id: member.user_id }));
      continue;
    }
    out[column] = row[column];
  }
  return out;
}

const show = (value: unknown) =>
  Array.isArray(value) ? `[${value.join(',')}]` : String(value);

function query(db: DbState, table: string) {
  const parts: string[] = [table];
  const eq: [string, unknown][] = [];
  const within: [string, unknown[]][] = [];
  let select = '*';
  let limit = Number.POSITIVE_INFINITY;
  const resolve = (single: boolean) => {
    db.queries.push(parts.join(' '));
    if (!(table in TABLES)) db.violations.push(`table ${table}`);
    const memberFilter = eq.find(
      ([c]) => c === 'workspace_members.user_id'
    )?.[1];
    const rows = (TABLES[table] ?? [])
      .filter((row) =>
        eq.every(([column, value]) =>
          column === 'workspace_members.user_id' ||
          column === 'workspace_members.type'
            ? MEMBERS.some(
                (m) =>
                  m.ws_id === row.id &&
                  eq.every(
                    ([key, expected]) =>
                      !key.startsWith('workspace_members.') ||
                      m[key.slice('workspace_members.'.length)] === expected
                  )
              )
            : row[column] === value
        )
      )
      .filter((row) =>
        within.every(([column, values]) => values.includes(row[column]))
      )
      .slice(0, limit)
      .map((row) => project(table, row, select, memberFilter));
    const data = single ? (rows[0] ?? null) : rows;
    db.returned.push(JSON.stringify(data));
    return Promise.resolve({
      data,
      error:
        single && !rows[0] ? { code: 'PGRST116', details: 'no rows' } : null,
    });
  };
  const builder: Record<string, unknown> = new Proxy(
    {},
    {
      get(_target, prop) {
        if (prop === 'then')
          return (ok: (v: unknown) => unknown, bad?: (e: unknown) => unknown) =>
            resolve(false).then(ok, bad);
        if (prop === 'single' || prop === 'maybeSingle')
          return () => resolve(true);
        const name = String(prop);
        return (...args: unknown[]) => {
          if (name === 'select') select = String(args[0] ?? '*');
          if (name === 'eq') eq.push([String(args[0]), args[1]]);
          if (name === 'in')
            within.push([String(args[0]), args[1] as unknown[]]);
          if (name === 'limit') limit = Number(args[0]);
          if (!['select', 'eq', 'in', 'order', 'limit'].includes(name))
            db.violations.push(`${table}.${name}`);
          parts.push(
            name === 'order'
              ? `order(${show(args[0])})`
              : `${name}(${args
                  .filter((a) => typeof a !== 'object' || Array.isArray(a))
                  .map(show)
                  .join(', ')})`
          );
          return builder;
        };
      },
    }
  );
  return builder;
}

/** An admin client that records every query and RPC and answers from ROWS. */
export function recordingClient(db: DbState, schema = 'public'): unknown {
  return new Proxy(
    {},
    {
      get(_target, prop) {
        if (prop === 'from') return (table: string) => query(db, table);
        if (prop === 'schema')
          return (next: string) => recordingClient(db, next);
        if (prop === 'rpc')
          return (name: string, args: Record<string, unknown>) => {
            const key = `${schema}.${name}`;
            db.queries.push(`rpc ${key} ${JSON.stringify(args)}`);
            if (!(key in RPCS)) db.violations.push(`rpc ${key}`);
            db.returned.push(JSON.stringify(RPCS[key] ?? null));
            return Promise.resolve({ data: RPCS[key] ?? null, error: null });
          };
        if (prop === 'then') return undefined;
        db.violations.push(`client.${String(prop)}`);
        return undefined;
      },
    }
  );
}

/** The exact queries each access lookup may issue, by lookup. */
export const adminQueries = {
  membership: (actor: string, ws: string) => [
    `workspaces select(id, workspace_members!inner()) eq(workspace_members.user_id, ${actor}) eq(workspace_members.type, MEMBER) eq(id, ${ws}) limit(1)`,
  ],
  membershipByHandle: (actor: string, handle: string) => [
    `workspaces select(id, workspace_members!inner()) eq(workspace_members.user_id, ${actor}) eq(handle, ${handle}) limit(1)`,
  ],
  membershipPersonal: (actor: string) => [
    `workspaces select(id, workspace_members!inner()) eq(workspace_members.user_id, ${actor}) eq(personal, true) limit(1)`,
  ],
  flag: (_actor: string, ws: string) => [
    `workspace_secrets select(name, value) eq(ws_id, ${ws}) in(name, [research_app]) order(created_at)`,
  ],
  landing: (actor: string, _ws?: string) => [
    `workspace_members select(ws_id) eq(user_id, ${actor}) eq(type, MEMBER) eq(ws_id, ${WS}) order(created_at) limit(20)`,
  ],
  /**
   * getPermissions({ user }) unchanged. Rows 1 and 3 are bound to the actor;
   * rows 2 (the workspace's creator_id, compared with the actor) and 4 (the
   * workspace's enabled default permissions for the member type) are
   * workspace-scoped, read only after membership, and listed for the Desk.
   */
  permissions: (actor: string, ws: string) => [
    `workspace_members select(type) eq(ws_id, ${ws}) eq(user_id, ${actor})`,
    `workspaces select(creator_id) eq(id, ${ws})`,
    `rpc private.workspace_active_role_permissions {"p_ws_id":"${ws}","p_user_id":"${actor}"}`,
    `workspace_default_permissions select(permission) eq(ws_id, ${ws}) eq(member_type, MEMBER) eq(enabled, true)`,
  ],
};
