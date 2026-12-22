import {
  decryptField,
  encryptWorkspaceKey,
  generateWorkspaceKey,
} from '@tuturuuu/utils/encryption';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const WS_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const USER_ID = '33333333-3333-4333-8333-333333333333';
const TASK_ID = '11111111-1111-4111-8111-111111111111';
const NAME = 'Prepare the salary review';
const MASTER_KEY = 'test-master-key-test-master-key-32';

type Row = Record<string, unknown>;

const state = vi.hoisted(() => ({
  keyRow: { data: null, error: null } as { data: unknown; error: unknown },
  writes: [] as { table: string; rows: unknown }[],
}));

function client() {
  return {
    from(table: string) {
      const write = (rows: unknown) => {
        state.writes.push({ table, rows });
        return query;
      };
      const query: Row = {
        select: () => query,
        eq: () => query,
        insert: write,
        upsert: write,
        maybeSingle: async () => state.keyRow,
        single: async () => ({
          data: { id: TASK_ID, name: NAME, priority: 'normal' },
          error: null,
        }),
        then: (resolve: (value: unknown) => unknown) =>
          resolve({ data: null, error: null }),
      };
      return query;
    },
  };
}

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createClient: vi.fn(async () => client()),
  createAdminClient: vi.fn(async () => client()),
}));
vi.mock('@/lib/app-session-user', () => ({
  resolveAuthenticatedSessionUser: vi.fn(async () => ({
    user: { id: USER_ID },
    supabase: client(),
  })),
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  verifyWorkspaceMembershipType: vi.fn(async () => ({ ok: true })),
}));

import { POST } from './route';

const create = () =>
  POST(
    new Request(`http://localhost/api/${WS_ID}/task/create`, {
      method: 'POST',
      body: JSON.stringify({ name: NAME, total_duration: 1 }),
    }),
    { params: Promise.resolve({ wsId: WS_ID }) }
  );

const events = () =>
  state.writes.find(({ table }) => table === 'workspace_calendar_events')
    ?.rows as Row[];

async function storeWorkspaceKey() {
  const key = generateWorkspaceKey();
  state.keyRow = {
    data: { encrypted_key: await encryptWorkspaceKey(key, MASTER_KEY) },
    error: null,
  };
  return key;
}

describe('events of a new task', () => {
  let log: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    state.keyRow = { data: null, error: null };
    state.writes = [];
    vi.stubEnv('ENCRYPTION_MASTER_KEY', MASTER_KEY);
    log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('have encrypted text in a workspace with a key', async () => {
    const key = await storeWorkspaceKey();
    expect((await create()).status).toBe(201);
    expect(events().length).toBeGreaterThan(0);
    for (const event of events()) {
      expect(event.is_encrypted).toBe(true);
      expect(event.title).not.toContain(NAME);
      expect(decryptField(event.title as string, key)).toContain(NAME);
      expect(event).toMatchObject({ ws_id: WS_ID, task_id: TASK_ID });
    }
  });

  it('have readable text in a workspace without a key', async () => {
    expect((await create()).status).toBe(201);
    expect(events()[0]).toMatchObject({
      title: expect.stringContaining(NAME),
      is_encrypted: false,
    });
  });

  it.each([
    [
      'the master key is missing',
      () => {
        vi.stubEnv('ENCRYPTION_MASTER_KEY', '');
      },
    ],
    [
      'the key row cannot be read',
      () => {
        state.keyRow = { data: null, error: new Error('lookup failed') };
      },
    ],
  ])('are refused with the task when %s', async (_cause, breakKey) => {
    await storeWorkspaceKey();
    breakKey();
    const response = await create();
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({
      code: 'E2EE_KEY_UNAVAILABLE',
    });
    expect(state.writes).toEqual([]);
  });

  it('keeps the task name out of the log', async () => {
    await create();
    expect(JSON.stringify(log.mock.calls)).not.toContain(NAME);
  });
});
