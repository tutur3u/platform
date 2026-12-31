// @vitest-environment node
import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

type Lease = { fingerprint: string; completed: boolean; held: boolean };
const mocks = vi.hoisted(() => ({
  leases: new Map<string, Lease>(),
  encrypted: false,
  coordinationDown: false,
}));

// The rules of the coordination service, kept in memory.
vi.mock('@tuturuuu/utils/coordination', () => ({
  coordinationKey: (id: string) => id,
  coordinate: async (input: {
    action: string;
    key: string;
    fingerprint: string;
  }) => {
    if (mocks.coordinationDown) throw new Error('down');
    const lease = mocks.leases.get(input.key);
    if (input.action === 'acquire') {
      if (lease && lease.fingerprint !== input.fingerprint)
        return { outcome: 'conflict' };
      if (lease?.held) return { outcome: 'busy' };
      const completed = lease?.completed ?? false;
      mocks.leases.set(input.key, {
        fingerprint: input.fingerprint,
        completed,
        held: true,
      });
      return { outcome: 'acquired', fresh: !lease, completed };
    }
    if (input.action === 'complete') lease!.completed = true;
    else lease!.held = false;
    return { outcome: input.action === 'complete' ? 'completed' : 'released' };
  },
}));
vi.mock('@/lib/workspace-encryption', () => ({
  getWorkspaceKeyForWrite: async () => null,
  encryptEventForStorage: async (_ws: string, event: { title: string }) => ({
    ...event,
    ...(mocks.encrypted && { title: `encrypted:${event.title}` }),
    is_encrypted: mocks.encrypted,
  }),
  decryptEventFromStorage: async (event: { title: string }) => ({
    ...event,
    title: event.title.replace('encrypted:', ''),
  }),
}));

import { addGoogleEvent, listGoogleAddCalendars } from './google-add';
import { fakeSupabase } from './test-fixtures/fake-supabase';

type Row = Record<string, unknown>;
type GoogleEvent = Row & { id: string; status?: string };
type Answer = (event: GoogleEvent) => Response | Promise<Response>;

const WS = 'workspace';
const ME = 'person';
const EMAIL = 'person@example.com';
const input = {
  requestId: '4f0c1f0e-6f0f-4a57-9d0a-0d4b7a5f3c11',
  connectionId: 'main',
  title: 'Design review',
  description: 'Private notes',
  start_at: '2027-01-04T02:00:00Z',
  end_at: '2027-01-04T03:00:00Z',
};

const token = (id: string, overrides: Row = {}) => ({
  id,
  access_token: `access-${id}`,
  refresh_token: `refresh-${id}`,
  user_id: ME,
  ws_id: WS,
  provider: 'google',
  account_email: EMAIL,
  is_active: true,
  ...overrides,
});
const connection = (id: string, overrides: Row = {}) => ({
  id,
  ws_id: WS,
  calendar_id: EMAIL,
  calendar_name: 'Main',
  color: null,
  is_enabled: true,
  provider: 'google',
  auth_token_id: 'account',
  workspace_calendar_id: 'workspace-calendar',
  access_role: null,
  ...overrides,
});

let google: Map<string, GoogleEvent>;
let requests: Array<{ method: string; url: URL; body: GoogleEvent | null }>;
let onInsert: Answer | null;
let db: ReturnType<typeof setup>;

const save = (event: GoogleEvent) => {
  google.set(event.id, event);
  return Response.json({ status: 'confirmed', ...event });
};
const failure = (status: number, message = 'secret Google text') =>
  Response.json({ error: { code: status, message } }, { status });

/** The database, with the unique key that events of a provider have. */
function setup(
  connections: Row[] = [connection('main')],
  tokens: Row[] = [token('account')]
) {
  const fake = fakeSupabase({
    calendar_auth_tokens: tokens,
    calendar_connections: connections,
    workspace_calendars: [],
    workspace_calendar_events: [],
  });
  const control = { insertError: null as Row | null };
  const events = () => fake.tables.workspace_calendar_events!;
  const from = (table: string) => {
    const builder = fake.client.from(table);
    if (table !== 'workspace_calendar_events') return builder;
    const insert = builder.insert;
    builder.insert = (row: Row) => {
      const taken = events().some(
        (event) =>
          event.external_event_id === row.external_event_id &&
          event.external_calendar_id === row.external_calendar_id
      );
      const error = control.insertError ?? (taken ? { code: '23505' } : null);
      if (!error) return insert(row);
      return {
        select: () => ({ single: async () => ({ data: null, error }) }),
      };
    };
    return builder;
  };
  return {
    control,
    events,
    client: { ...fake.client, from } as unknown as TypedSupabaseClient,
  };
}

const add = (overrides: Row = {}, userId = ME, wsId = WS) =>
  addGoogleEvent({
    sbAdmin: db.client,
    wsId,
    userId,
    input: { ...input, ...overrides },
  });
const inserts = () => requests.filter(({ method }) => method === 'POST');

beforeEach(() => {
  mocks.leases.clear();
  mocks.encrypted = false;
  mocks.coordinationDown = false;
  google = new Map();
  requests = [];
  onInsert = null;
  db = setup();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.stubGlobal(
    'fetch',
    async (target: string | URL | Request, init?: RequestInit) => {
      const url = new URL(target instanceof Request ? target.url : target);
      const method = init?.method ?? 'GET';
      if (url.hostname === 'oauth2.googleapis.com')
        return Response.json({ error: 'invalid_grant' }, { status: 400 });
      const body = init?.body ? JSON.parse(String(init.body)) : null;
      requests.push({ method, url, body });
      if (method === 'GET') {
        const event = google.get(url.pathname.split('/').at(-1)!);
        return event ? Response.json(event) : failure(404);
      }
      if (onInsert) return onInsert(body);
      return google.has(body.id) ? failure(409) : save(body);
    }
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('adding one event to Google', () => {
  it('sends no guests and no e-mails, and stores what Google has', async () => {
    const saved = await add();

    expect(inserts()).toHaveLength(1);
    const { url, body } = inserts()[0]!;
    expect(decodeURIComponent(url.pathname)).toContain(`/${EMAIL}/events`);
    expect(url.searchParams.get('sendUpdates')).toBe('none');
    expect(Object.keys(body!).sort()).toEqual([
      'description',
      'end',
      'extendedProperties',
      'id',
      'location',
      'start',
      'summary',
    ]);
    expect(saved).toMatchObject({
      connectionId: 'main',
      accountEmail: EMAIL,
      event: { title: 'Design review', ws_id: WS, provider: 'google' },
    });
    expect(db.events()).toEqual([
      expect.objectContaining({
        external_calendar_id: EMAIL,
        external_event_id: body!.id,
        source_calendar_id: 'workspace-calendar',
        sync_status: 'synced',
      }),
    ]);
  });

  it('stores encrypted text where the workspace asks for it', async () => {
    mocks.encrypted = true;
    expect((await add()).event.title).toBe('Design review');
    expect(db.events()[0]).toMatchObject({
      title: 'encrypted:Design review',
      is_encrypted: true,
    });
  });

  it('refuses text that would not fit encrypted, before asking Google', async () => {
    mocks.encrypted = true;
    await expect(add({ title: 'x'.repeat(255) })).rejects.toMatchObject({
      code: 'EVENT_TEXT_TOO_LONG',
    });
    expect(requests).toEqual([]);
  });
});

describe('the same request twice', () => {
  it('gives the same event again', async () => {
    const first = await add();
    expect(await add()).toEqual(first);
    expect(inserts()).toHaveLength(1);
    expect(google.size).toBe(1);
    expect(db.events()).toHaveLength(1);
  });

  it('always gives text for the description and the location', async () => {
    await add();
    Object.assign(db.events()[0]!, { description: null, location: null });
    expect((await add()).event).toMatchObject({
      description: '',
      location: '',
    });
  });

  it('gives it also after the service forgot the request', async () => {
    const first = await add();
    mocks.leases.clear();
    expect(await add()).toEqual(first);
    expect(google.size).toBe(1);
    expect(db.events()).toHaveLength(1);
  });

  it('finds the event when Google saved it but its answer was lost', async () => {
    onInsert = (event) => {
      save(event);
      throw new Error('connection lost');
    };
    await expect(add()).rejects.toMatchObject({ code: 'NOT_CONFIRMED' });
    expect(db.events()).toEqual([]);

    onInsert = null;
    expect((await add()).event.title).toBe('Design review');
    expect(google.size).toBe(1);
    expect(db.events()).toHaveLength(1);
  });

  it('finds the event when only our own storing failed', async () => {
    db.control.insertError = { code: '57014' };
    await expect(add()).rejects.toMatchObject({ code: '57014' });
    db.control.insertError = null;
    await add();
    expect(google.size).toBe(1);
    expect(db.events()).toHaveLength(1);
  });

  it('waits for the first one instead of sending beside it', async () => {
    let finish = () => {};
    const reached = new Promise<void>((started) => {
      onInsert = async (event) => {
        started();
        await new Promise<void>((resolve) => {
          finish = resolve;
        });
        return save(event);
      };
    });
    const first = add();
    await reached;
    await expect(add()).rejects.toMatchObject({ code: 'STILL_SAVING' });
    finish();
    await first;
    expect(inserts()).toHaveLength(1);
  });

  it.each([
    ['a new title', { title: 'Other' }],
    ['another time', { end_at: '2027-01-04T04:00:00Z' }],
    ['another calendar', { connectionId: 'second' }],
  ])('refuses %s, also after the service forgot it', async (_, change) => {
    db = setup(
      [
        connection('main'),
        connection('second', {
          auth_token_id: 'other-account',
          calendar_id: 'second@example.com',
        }),
      ],
      [
        token('account'),
        token('other-account', { account_email: 'second@example.com' }),
      ]
    );
    await add();
    await expect(add(change)).rejects.toMatchObject({ code: 'ID_USED' });
    mocks.leases.clear();
    await expect(add(change)).rejects.toMatchObject({ code: 'ID_USED' });
    expect(google.size).toBe(1);
    expect(db.events()).toHaveLength(1);
  });

  it.each([true, false])(
    'never brings a deleted event back (remembered: %s)',
    async (remembered) => {
      await add();
      const [event] = google.values();
      event!.status = 'cancelled';
      db.events().length = 0;
      if (!remembered) mocks.leases.clear();

      await expect(add()).rejects.toMatchObject({ code: 'EVENT_DELETED' });
      expect(db.events()).toEqual([]);
    }
  );

  it('keeps the same id of two people and two workspaces apart', async () => {
    db = setup(
      [connection('main'), connection('main', { ws_id: 'team' })],
      [token('account'), token('account', { ws_id: 'team' })]
    );
    await add();
    await add({}, ME, 'team');
    expect(google.size).toBe(2);

    // Two people can each have connected the same Google account.
    db = setup(
      [connection('main'), connection('other', { auth_token_id: 'other' })],
      [token('account'), token('other', { user_id: 'colleague' })]
    );
    google.clear();
    mocks.leases.clear();
    await add();
    await add({ connectionId: 'other' }, 'colleague');
    expect(google.size).toBe(2);
  });
});

describe('the account was connected again meanwhile', () => {
  const primaryCopy = () => ({
    ...db.events()[0],
    id: 'primary-copy',
    external_calendar_id: 'primary',
  });

  it('takes a lost answer with only a "primary" copy as saved', async () => {
    await add();
    db.events().splice(0, 1, primaryCopy());
    mocks.leases.get(inserts()[0]!.body!.id)!.completed = false;

    const again = await add();
    expect(again.event).toMatchObject({ external_calendar_id: EMAIL });
    expect(google.size).toBe(1);
    expect(db.events()).toHaveLength(2);
  });

  it.each(['before', 'after'])(
    'answers with its own row when the copy comes %s it',
    async (order) => {
      const first = await add();
      if (order === 'before') db.events().unshift(primaryCopy());
      else db.events().push(primaryCopy());

      expect(await add()).toEqual(first);
      mocks.leases.clear();
      expect(await add()).toEqual(first);
      expect(db.events()).toHaveLength(2);
    }
  );

  it('still refuses an id that another calendar has', async () => {
    await add();
    db.events()[0]!.external_calendar_id = 'team@group.calendar';
    await expect(add()).rejects.toMatchObject({ code: 'ID_USED' });
  });
});

describe('Google is read in the same seconds', () => {
  it('keeps the copy that the sync stored first', async () => {
    onInsert = (event) => {
      db.events().push({
        id: 'from-sync',
        ws_id: WS,
        provider: 'google',
        title: 'Design review',
        external_calendar_id: EMAIL,
        external_event_id: event.id,
      });
      return save(event);
    };
    const saved = await add();
    expect(saved.event).toMatchObject({ id: 'from-sync' });
    onInsert = null;
    expect((await add()).event).toMatchObject({ id: 'from-sync' });
    expect(db.events()).toHaveLength(1);
    expect(google.size).toBe(1);
  });
});

describe('unclear and refused answers', () => {
  it('says "refused" only for a first try that Google turned down', async () => {
    onInsert = () => failure(403);
    await expect(add()).rejects.toMatchObject({ code: 'GOOGLE_REFUSED' });
    // Nothing exists after it, so a new request cannot make a second event.
    expect(google.size).toBe(0);
    expect(db.events()).toEqual([]);
    await expect(add()).rejects.toMatchObject({ code: 'NOT_CONFIRMED' });
  });

  it('never says "refused" for an event that is stored here', async () => {
    await add();
    mocks.leases.clear();
    onInsert = () => failure(403);
    await expect(add()).rejects.toMatchObject({ code: 'NOT_CONFIRMED' });
  });

  it('says "refused" when the account has to be connected again', async () => {
    onInsert = () => failure(401);
    await expect(add()).rejects.toMatchObject({ code: 'GOOGLE_REFUSED' });
    expect(db.events()).toEqual([]);
  });

  it('leaves it open when Google has a problem, and asks only once', async () => {
    onInsert = () => failure(503);
    await expect(add()).rejects.toMatchObject({ code: 'NOT_CONFIRMED' });
    expect(inserts()).toHaveLength(1);
  });

  it('leaves it open when Google knows the id but does not show it', async () => {
    onInsert = () => failure(409);
    await expect(add()).rejects.toMatchObject({ code: 'NOT_CONFIRMED' });
  });

  it('sends nothing while the coordination service is away', async () => {
    mocks.coordinationDown = true;
    await expect(add()).rejects.toMatchObject({ code: 'NOT_CONFIRMED' });
    expect(requests).toEqual([]);
  });

  it('keeps text and tokens out of the logs', async () => {
    onInsert = () => failure(500);
    await expect(add()).rejects.toMatchObject({ code: 'NOT_CONFIRMED' });
    const logged = JSON.stringify(vi.mocked(console.error).mock.calls);
    expect(logged).not.toMatch(/secret|access-|refresh-|Design|Private|@/u);
  });
});

describe('only the main calendar of the person’s own account', () => {
  const refused: Array<[string, Row, Row]> = [
    ['a second or shared calendar', { calendar_id: 'team@group.calendar' }, {}],
    ['an account without a stored address', {}, { account_email: null }],
    ['the account of somebody else', {}, { user_id: 'somebody' }],
    ['a disconnected account', {}, { is_active: false }],
    ['a calendar that is switched off', { is_enabled: false }, {}],
    ['a calendar of another workspace', { ws_id: 'other' }, {}],
    ['an account of another workspace', {}, { ws_id: 'other' }],
    [
      'an Outlook calendar',
      { provider: 'microsoft' },
      { provider: 'microsoft' },
    ],
  ];

  it.each(refused)('leaves out %s', async (_, calendar, account) => {
    db = setup([connection('main', calendar)], [token('account', account)]);
    expect(
      await listGoogleAddCalendars({ sbAdmin: db.client, wsId: WS, userId: ME })
    ).toEqual([]);
    await expect(add()).rejects.toMatchObject({ code: 'CALENDAR_UNAVAILABLE' });
    expect(requests).toEqual([]);
  });

  it('offers it without anything secret', async () => {
    expect(
      await listGoogleAddCalendars({ sbAdmin: db.client, wsId: WS, userId: ME })
    ).toEqual([
      {
        connectionId: 'main',
        name: 'Main',
        accountEmail: EMAIL,
        color: null,
      },
    ]);
  });

  it('is closed while recoverable Google operations are on', async () => {
    vi.stubEnv('CALENDAR_GOOGLE_COLOR_OPERATIONS_ENABLED', 'true');
    expect(
      await listGoogleAddCalendars({ sbAdmin: db.client, wsId: WS, userId: ME })
    ).toEqual([]);
    await expect(add()).rejects.toMatchObject({ code: 'CALENDAR_UNAVAILABLE' });
    expect(requests).toEqual([]);
  });
});
