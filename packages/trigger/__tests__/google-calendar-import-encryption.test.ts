import {
  decryptField,
  encryptWorkspaceKey,
  generateWorkspaceKey,
} from '@tuturuuu/utils/encryption';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  get: vi.fn(),
  keyRow: vi.fn(),
  list: vi.fn(),
  rpc: vi.fn(),
}));
vi.mock('@tuturuuu/google', () => ({
  OAuth2Client: class {
    setCredentials() {}
  },
  google: { calendar: () => ({ events: { get: m.get, list: m.list } }) },
}));
vi.mock('../src/google-calendar-color-context', () => ({
  getGoogleCalendarColorContext: async () => ({}),
}));
vi.mock('../src/calendar-sync-coordination', () => ({
  updateLastUpsert: async () => {},
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => ({
    rpc: m.rpc,
    from: (table: string) => {
      if (table === 'workspace_encryption_keys')
        return workspaceKeyTable(m.keyRow);
      const query = {
        select: () => query,
        eq: () => query,
        gt: () => query,
        order: () => query,
        limit: async () => ({
          data: [{ id: AUTH_TOKEN_ID, access_token: 'fixture-access' }],
          error: null,
        }),
      };
      return query;
    },
  }),
}));

import { performFullSyncForWorkspace } from '../src/google-calendar-full-sync';
import { performIncrementalSyncForWorkspace } from '../src/google-calendar-incremental-sync';
import { workspaceKeyTable } from './workspace-key-table';

const AUTH_TOKEN_ID = 'bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb';
const WS_ID = 'aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa';
const MASTER_KEY = 'fixture-master-key';
const workspaceKey = generateWorkspaceKey();

const item = (id: string, text: Record<string, string> = {}) => ({
  id,
  status: 'confirmed',
  summary: 'Fixture title',
  description: 'Fixture notes',
  location: 'Fixture room',
  start: { dateTime: '2026-10-01T10:00:00Z' },
  end: { dateTime: '2026-10-01T11:00:00Z' },
  ...text,
});

type StoredRow = {
  title: string;
  description: string;
  location: string;
  is_encrypted: boolean;
};

const storedRows = () =>
  m.rpc.mock.calls
    .filter(([name]) => name === 'apply_calendar_google_import')
    .flatMap(([, args]) => args.p_events as StoredRow[]);

const readable = (row: StoredRow) => [
  decryptField(row.title, workspaceKey),
  decryptField(row.description, workspaceKey),
  decryptField(row.location, workspaceKey),
];

const FIXTURE_TEXT = ['Fixture title', 'Fixture notes', 'Fixture room'];

async function useWorkspaceKey() {
  const encrypted_key = await encryptWorkspaceKey(workspaceKey, MASTER_KEY);
  m.keyRow.mockReturnValue({ data: { encrypted_key }, error: null });
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv('ENCRYPTION_MASTER_KEY', MASTER_KEY);
  m.keyRow.mockReturnValue({ data: null, error: null });
  m.list.mockResolvedValue({
    data: { items: [item('event')], nextSyncToken: 'next' },
  });
  m.rpc.mockImplementation(async (name, args) => {
    if (name === 'capture_calendar_google_import')
      return {
        data: {
          id: 'cccccccc-cccc-4ccc-cccc-cccccccccccc',
          wsId: args.p_ws_id,
          calendarId: args.p_calendar_id,
          authTokenId: args.p_auth_token_id,
        },
        error: null,
      };
    if (name === 'list_deferred_calendar_google_imports')
      return { data: [], error: null };
    if (name === 'apply_calendar_google_import')
      return {
        data: {
          inserted: args.p_events.length,
          updated: 0,
          deleted: 0,
          deferred: 0,
        },
        error: null,
      };
    return { data: [{ success: true, sync_token: 'old' }], error: null };
  });
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe.each([
  ['full', performFullSyncForWorkspace],
  ['incremental', performIncrementalSyncForWorkspace],
] as const)('%s import of event text', (_name, sync) => {
  const run = () => sync('selected', WS_ID, 'fixture-access', 'refresh');

  it('stores encrypted text in a workspace with a key', async () => {
    await useWorkspaceKey();
    await run();
    const [row] = storedRows();
    expect(row?.is_encrypted).toBe(true);
    expect(JSON.stringify(row)).not.toContain('Fixture');
    expect(readable(row!)).toEqual(FIXTURE_TEXT);
  });

  it('stores readable text in a workspace without a key', async () => {
    await run();
    expect(storedRows()).toEqual([
      expect.objectContaining({
        title: 'Fixture title',
        description: 'Fixture notes',
        location: 'Fixture room',
        is_encrypted: false,
      }),
    ]);
  });

  it.each(['no master key', 'another master key', 'a failed lookup'])(
    'imports nothing with %s',
    async (cause) => {
      await useWorkspaceKey();
      if (cause === 'no master key') vi.stubEnv('ENCRYPTION_MASTER_KEY', '');
      if (cause === 'another master key')
        vi.stubEnv('ENCRYPTION_MASTER_KEY', 'another-key');
      if (cause === 'a failed lookup')
        m.keyRow.mockReturnValue({ data: null, error: { code: '57014' } });
      await expect(run()).rejects.toThrow('key is unavailable');
      expect(m.list).not.toHaveBeenCalled();
      expect(m.rpc).not.toHaveBeenCalled();
    }
  );

  it('keeps the sync position when the key is lost during the import', async () => {
    await useWorkspaceKey();
    m.list.mockImplementation(async () => {
      m.keyRow.mockReturnValue({ data: null, error: { code: '57014' } });
      return { data: { items: [item('event')], nextSyncToken: 'next' } };
    });
    await expect(run()).rejects.toThrow('batch sync failed');
    expect(storedRows()).toEqual([]);
    expect(m.rpc).not.toHaveBeenCalledWith(
      'atomic_sync_token_operation',
      expect.objectContaining({ p_operation: 'update' })
    );
  });

  it('encrypts an event that was deferred earlier', async () => {
    await useWorkspaceKey();
    const original = m.rpc.getMockImplementation()!;
    m.rpc.mockImplementation(async (name, args) =>
      name === 'list_deferred_calendar_google_imports'
        ? { data: ['deferred'], error: null }
        : original(name, args)
    );
    m.get.mockResolvedValue({ data: item('deferred') });
    m.list.mockResolvedValue({ data: { items: [], nextSyncToken: 'next' } });
    await run();
    const rows = storedRows();
    expect(rows).toHaveLength(1);
    expect(rows[0]?.is_encrypted).toBe(true);
    expect(readable(rows[0]!)).toEqual(FIXTURE_TEXT);
  });

  it.each([true, false])(
    'shortens long text to what the table accepts (key: %s)',
    async (withKey) => {
      if (withKey) await useWorkspaceKey();
      m.list.mockResolvedValue({
        data: {
          items: [
            item('event', {
              summary: 'ế'.repeat(400),
              description: 'ế'.repeat(12_000),
              location: 'ế'.repeat(1_200),
            }),
          ],
          nextSyncToken: 'next',
        },
      });
      await run();
      const [row] = storedRows();
      expect(row?.title.length).toBeLessThanOrEqual(255);
      expect(row?.description.length).toBeLessThanOrEqual(10_000);
      expect(row?.location.length).toBeLessThanOrEqual(1_000);
      const texts = withKey
        ? readable(row!)
        : [row!.title, row!.description, row!.location];
      for (const text of texts) expect(text).toMatch(/^ế+$/u);
    }
  );

  it('writes no event text to the log', async () => {
    const logged: unknown[] = [];
    for (const level of ['debug', 'error', 'info', 'log', 'warn'] as const)
      vi.spyOn(console, level).mockImplementation((...args) => {
        logged.push(args);
      });
    await run();
    expect(JSON.stringify(logged)).not.toContain('Fixture');
  });
});
