import {
  encryptCalendarEventFields,
  encryptWorkspaceKey,
  generateWorkspaceKey,
} from '@tuturuuu/utils/encryption';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildMiraContext } from '../context-builder';
import { executeMiraTool } from '../mira-tool-dispatcher';
import type { MiraToolContext } from '../mira-tool-types';
import { ENCRYPTION_UNAVAILABLE_MESSAGE } from './helpers/encryption';

// The encryption module is the real one: the workspace key is wrapped, the
// stored rows are encrypted, and only the master key setting comes and goes.
const mocks = vi.hoisted(() => ({
  keyRow: vi.fn(),
  keyInsert: vi.fn(),
  createThroughCalendar: vi.fn(),
  updateThroughCalendar: vi.fn(),
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => {
    const query = {
      select: () => query,
      eq: () => query,
      maybeSingle: mocks.keyRow,
      insert: mocks.keyInsert,
    };
    return { from: () => query };
  },
}));
vi.mock('@tuturuuu/internal-api/calendar', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tuturuuu/internal-api/calendar')>()),
  createWorkspaceCalendarEvent: mocks.createThroughCalendar,
  updateWorkspaceCalendarEvent: mocks.updateThroughCalendar,
}));
vi.mock('../../memory', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../memory')>()),
  buildAiMemoryContext: vi.fn(async () => ''),
}));

const MASTER_KEY = 'synthetic-master-key';
const WS_ID = '00000000-0000-4000-8000-000000000001';
const text = {
  title: 'Quarterly review',
  description: 'Bring the signed offer',
  location: 'Room 12',
};
const times = {
  start_at: '2026-11-15T01:00:00.000Z',
  end_at: '2026-11-15T02:00:00.000Z',
};
const newEvent = {
  ...text,
  startAt: times.start_at,
  endAt: times.end_at,
};

let stored: typeof text;
let writes: Array<{ table: string; op: string; payload: unknown }>;

/** Answers event reads with the stored row and records every write. */
function supabaseStub() {
  const from = (table: string) => {
    const rows =
      table === 'workspace_calendar_events'
        ? [{ id: 'e1', ...stored, ...times, is_encrypted: true, locked: false }]
        : [];
    const query: unknown = new Proxy(
      {},
      {
        get(_target, name) {
          if (name === 'then')
            return (resolve: (value: unknown) => unknown) =>
              resolve({ data: rows, error: null });
          if (name === 'single' || name === 'maybeSingle')
            return async () => ({ data: rows[0] ?? null, error: null });
          if (['insert', 'update', 'upsert', 'delete'].includes(String(name)))
            return (payload: unknown) => {
              writes.push({ table, op: String(name), payload });
              return query;
            };
          return () => query;
        },
      }
    );
    return query;
  };
  const client = {
    from,
    schema: () => client,
    rpc: async () => ({ data: null, error: null }),
  };
  return client as unknown as MiraToolContext['supabase'];
}

const context = (
  overrides: Partial<MiraToolContext> = {}
): MiraToolContext => ({
  userId: 'user-1',
  wsId: WS_ID,
  timezone: 'UTC',
  supabase: supabaseStub(),
  authorizeWorkspaceTools: async () => true,
  ...overrides,
});

const prompt = async () =>
  (
    await buildMiraContext({
      userId: 'user-1',
      wsId: WS_ID,
      supabase: supabaseStub(),
      timezone: 'UTC',
      withoutPermission: () => false,
      latestUserMessage: "what's on my calendar this week?",
    })
  ).contextString;

/** Neither the readable text nor what is stored for it may reach the model. */
function expectNoEventText(output: unknown) {
  const shown = typeof output === 'string' ? output : JSON.stringify(output);
  for (const value of [...Object.values(text), ...Object.values(stored)])
    expect(shown).not.toContain(value);
}

beforeEach(async () => {
  vi.resetAllMocks();
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => {
      throw new Error('no network in this test');
    })
  );
  writes = [];
  const key = generateWorkspaceKey();
  stored = encryptCalendarEventFields(text, key) as typeof text;
  mocks.keyRow.mockResolvedValue({
    data: { encrypted_key: await encryptWorkspaceKey(key, MASTER_KEY) },
    error: null,
  });
  mocks.keyInsert.mockResolvedValue({ error: null });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe.each([
  ['missing', undefined],
  ['blank', '  '],
])('encrypted workspace, master key %s', (_name, value) => {
  beforeEach(() => {
    vi.stubEnv('ENCRYPTION_MASTER_KEY', value);
  });

  it('refuses a new event and writes nothing', async () => {
    await expect(
      executeMiraTool('create_event', newEvent, context())
    ).resolves.toEqual({ error: ENCRYPTION_UNAVAILABLE_MESSAGE });
    expect(writes).toEqual([]);
  });

  it.each(['title', 'description', 'location'] as const)(
    'refuses a new %s for an event and writes nothing',
    async (field) => {
      await expect(
        executeMiraTool(
          'update_event',
          { eventId: 'e1', [field]: 'New text' },
          context()
        )
      ).resolves.toEqual({ error: ENCRYPTION_UNAVAILABLE_MESSAGE });
      expect(writes).toEqual([]);
    }
  );

  it('moves an event without touching its text', async () => {
    await executeMiraTool(
      'update_event',
      { eventId: 'e1', startAt: times.end_at },
      context()
    );
    expect(writes).toEqual([
      {
        table: 'workspace_calendar_events',
        op: 'update',
        payload: { start_at: times.end_at },
      },
    ]);
  });

  it('leaves text changes of a signed-in chat to Calendar', async () => {
    mocks.createThroughCalendar.mockRejectedValue(new Error('not saved'));
    mocks.updateThroughCalendar.mockRejectedValue(new Error('not saved'));
    const signedIn = context({ requestHeaders: new Headers() });
    await expect(
      executeMiraTool('create_event', newEvent, signedIn)
    ).resolves.toEqual({ success: false, error: 'not saved' });
    await expect(
      executeMiraTool(
        'update_event',
        { eventId: 'e1', title: 'New text' },
        signedIn
      )
    ).resolves.toEqual({ success: false, error: 'not saved' });
    expect(mocks.createThroughCalendar).toHaveBeenCalledTimes(1);
    expect(mocks.updateThroughCalendar).toHaveBeenCalledTimes(1);
    expect(writes).toEqual([]);
  });

  it('gives the model the time of an event but none of its text', async () => {
    const upcoming = await executeMiraTool(
      'get_upcoming_events',
      {},
      context()
    );
    expect(upcoming).toMatchObject({
      count: 1,
      events: [{ id: 'e1', title: null, encryptionUnavailable: true }],
    });
    expectNoEventText(upcoming);

    const day = await executeMiraTool(
      'get_day_overview',
      { date: '2026-11-15' },
      context()
    );
    expect(day).toMatchObject({
      calendar: {
        events: [{ id: 'e1', title: null, encryptionUnavailable: true }],
      },
    });
    expectNoEventText(day);

    const instructions = await prompt();
    expect(instructions).toMatch(/01:00.+–02:00.+: busy$/mu);
    expectNoEventText(instructions);
  });

  it('creates no workspace key', async () => {
    mocks.keyRow.mockResolvedValue({ data: null, error: null });
    await expect(
      executeMiraTool('enable_e2ee', {}, context())
    ).resolves.toMatchObject({ success: false });
    expect(mocks.keyInsert).not.toHaveBeenCalled();
  });
});

describe('encrypted workspace, master key set', () => {
  beforeEach(() => {
    vi.stubEnv('ENCRYPTION_MASTER_KEY', MASTER_KEY);
  });

  it('stores encrypted text and reads the stored event', async () => {
    await expect(
      executeMiraTool('create_event', newEvent, context())
    ).resolves.toMatchObject({ success: true });
    expect(writes).toEqual([
      {
        table: 'workspace_calendar_events',
        op: 'insert',
        payload: expect.objectContaining({ is_encrypted: true }),
      },
    ]);
    expectNoEventText(writes);

    await expect(
      executeMiraTool('get_upcoming_events', {}, context())
    ).resolves.toMatchObject({ events: [text] });
    await expect(
      executeMiraTool('get_day_overview', { date: '2026-11-15' }, context())
    ).resolves.toMatchObject({ calendar: { events: [{ title: text.title }] } });
    await expect(prompt()).resolves.toMatch(/: Quarterly review @ Room 12$/mu);
  });
});
