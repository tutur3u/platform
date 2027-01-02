import { KeptAdds } from '../src/data/kept-adds';
import type { AccountReads } from '../src/data/account-api';
import type { TaskService } from '../src/data/task-api';
import { AppSession } from '../src/state/app-session';
import { calendarAddOf } from '../src/state/calendar-add-controller';
import { accessTo, CalendarServer } from './calendar-server';
import { FakeAuth, type FakeResponse, json } from './fakes';
import { FakeEntry } from './kept-entry';

const day = { year: 2027, month: 1, day: 4 };
const work = {
  connectionId: 'c-1',
  name: 'Work',
  accountEmail: 'me@example.test',
};
const DAY_MS = 24 * 60 * 60_000;

let server: CalendarServer;
let entry: FakeEntry;
/** What the server does with a new event: save it or not, then answer or not. */
let lose: { saved: boolean } | null;
let now: number;

beforeEach(() => {
  server = new CalendarServer();
  server.googleCalendars = [work];
  entry = new FakeEntry();
  lose = null;
  now = Date.parse('2026-12-30T03:00:00Z');
  jest.spyOn(Date, 'now').mockImplementation(() => now);
  server.rule = async (request) => {
    if (request.method !== 'POST' || !lose) return null;
    const { saved } = lose;
    lose = null;
    if (saved) {
      await server.fetch(request.url.href, {
        method: 'POST',
        body: JSON.stringify(request.body),
      });
      server.requests.pop();
    }
    throw new Error('connection lost');
  };
});
afterEach(() => jest.restoreAllMocks());

/** The app as it opens the calendar: nothing in memory, the same phone. */
async function start({ userId = 'user-1', workspaceId = 'mine' } = {}) {
  const keptAdds = new KeptAdds(entry);
  const stop = new AbortController();
  const access = accessTo(server, stop.signal, undefined, { userId, keptAdds });
  const add = calendarAddOf(access, workspaceId);
  await add.show();
  /** Waits until everything was written or deleted. */
  const settled = () => keptAdds.unsaved(userId);
  return { add, keptAdds, stop, settled, state: () => add.getSnapshot() };
}

const posts = () =>
  server.requests
    .filter(({ method }) => method === 'POST')
    .map(({ body }) => body);

async function saveNew(
  { add, state }: Awaited<ReturnType<typeof start>>,
  title = 'Review'
) {
  add.openForm(day, 'Asia/Ho_Chi_Minh');
  const draft = state().form?.draft;
  if (!draft) throw new Error('no form');
  add.change({ ...draft, title, location: 'Room 2' });
  await add.save();
}

test.each([
  ['there', true],
  ['missing', false],
])(
  'after a restart the person sends it again, with the event %s',
  async (_name, saved) => {
    lose = { saved };
    await saveNew(await start());
    expect(entry.value).toContain('Review');

    const { add, settled, state } = await start();
    expect(posts()).toHaveLength(1);
    expect(state()).toMatchObject({
      open: false,
      form: {
        draft: {
          title: 'Review',
          location: 'Room 2',
          start: { day: 4, hour: 9 },
          timeZone: 'Asia/Ho_Chi_Minh',
        },
        unconfirmed: { calendar: { accountEmail: 'me@example.test' } },
      },
    });

    await add.tryAgain();
    expect(posts()[1]).toEqual(posts()[0]);
    expect(server.events).toHaveLength(1);
    expect(state().notice?.kind).toBe('added');
    await settled();
    expect(entry.value).toBeNull();
  }
);

test('every field of the request comes back after a restart', async () => {
  lose = { saved: false };
  const app = await start();
  app.add.openForm(day, 'Asia/Ho_Chi_Minh');
  const draft = app.state().form?.draft;
  if (!draft) throw new Error('no form');
  app.add.change({
    ...draft,
    title: 'Review',
    description: 'Bring "notes"\nand <b>pens</b>',
    location: 'Phòng 2',
  });
  await app.add.save();

  const { add } = await start();
  await add.tryAgain();
  const [first, second] = posts();
  expect(first).toEqual({
    requestId: expect.stringMatching(/^id-\d+$/u),
    connectionId: 'c-1',
    title: 'Review',
    description: 'Bring "notes"\nand <b>pens</b>',
    location: 'Phòng 2',
    start_at: '2027-01-04T02:00:00.000Z',
    end_at: '2027-01-04T03:00:00.000Z',
  });
  expect(second).toEqual(first);
});

test('the request is on the phone before it is sent', async () => {
  let kept: string | null = null;
  server.rule = ({ method }) => {
    if (method === 'POST') kept = entry.value;
    return null;
  };
  const app = await start();
  await saveNew(app);
  await app.settled();
  expect(kept).toContain('Review');
  expect(entry.value).toBeNull();
});

test('nothing is sent when the phone cannot keep it', async () => {
  const app = await start();
  entry.broken = true;
  await saveNew(app);
  expect(posts()).toHaveLength(0);
  expect(app.state().form).toMatchObject({
    problem: 'notKept',
    unconfirmed: null,
    draft: { title: 'Review' },
  });
});

test('nothing is added while the phone cannot say what it kept', async () => {
  entry.broken = true;
  const { add, state } = await start();
  add.openForm(day, 'UTC');
  expect(state()).toMatchObject({ restored: false, form: null });
  entry.broken = false;
  await add.show();
  expect(state().restored).toBe(true);
});

test('leaving before the phone stored it keeps and sends nothing', async () => {
  const { add, settled, state, stop } = await start();
  add.openForm(day, 'UTC');
  const draft = state().form?.draft;
  if (!draft) throw new Error('no form');
  add.change({ ...draft, title: 'Review' });
  const saving = add.save();
  stop.abort();
  await saving;
  await settled();
  expect(posts()).toHaveLength(0);
  expect(entry.value).toBeNull();
});

test('leaving after the phone stored it keeps it, and sends nothing', async () => {
  const app = await start();
  const set = entry.set.bind(entry);
  jest.spyOn(entry, 'set').mockImplementationOnce(async (value) => {
    await set(value);
    app.stop.abort();
  });
  await saveNew(app);
  await app.settled();
  expect(posts()).toHaveLength(0);
  expect((await start()).state().form?.unconfirmed).toBeTruthy();
  expect(posts()).toHaveLength(0);
});

test.each([
  ['before its turn', false],
  ['while the phone reads', true],
])(
  'an event left %s never reaches the phone of the next account',
  async (_, ownRead) => {
    const earlier = await start();
    const next = await start({ userId: 'user-2' });
    lose = { saved: false };
    await saveNew(next, 'Of the next account');
    const kept = entry.value;
    expect(kept).toContain('Of the next account');

    // The phone answers only after the earlier account was left.
    const get = entry.get.bind(entry);
    const reading = Promise.withResolvers<void>();
    const answer = Promise.withResolvers<void>();
    jest.spyOn(entry, 'get').mockImplementationOnce(async () => {
      reading.resolve();
      await answer.promise;
      return ownRead ? null : get();
    });
    // Another step of the phone comes first, or the save itself reads.
    if (!ownRead) void earlier.keptAdds.tidy();
    const saving = saveNew(earlier, 'Of the earlier account');
    await reading.promise;
    earlier.stop.abort();
    answer.resolve();
    await saving;
    await earlier.keptAdds.tidy();
    expect(entry.value).toBe(kept);
    expect(posts()).toHaveLength(1);
  }
);

test('another workspace of the same account does not see it', async () => {
  lose = { saved: false };
  await saveNew(await start());
  expect((await start({ workspaceId: 'team' })).state().form).toBeNull();
  expect((await start()).state().form?.unconfirmed).toBeTruthy();
});

test('each workspace keeps one, and settling it leaves the other', async () => {
  for (const workspaceId of ['mine', 'team']) {
    lose = { saved: false };
    await saveNew(await start({ workspaceId }), `For ${workspaceId}`);
  }
  const { add, settled } = await start({ workspaceId: 'team' });
  add.discard();
  await settled();
  expect((await start()).state().form?.draft.title).toBe('For mine');
  expect(entry.value).not.toContain('For team');
});

test('another account never sees it, and it waits for its own', async () => {
  lose = { saved: false };
  await saveNew(await start());
  const { state } = await start({ userId: 'user-2' });
  expect(state()).toMatchObject({ form: null, notice: null });
  expect((await start()).state().form?.draft.title).toBe('Review');
});

/** An open app with nobody signed in, on the same phone. */
async function openApp() {
  const auth = new FakeAuth();
  const keptAdds = new KeptAdds(entry);
  const waiting = () => new Promise<never>(() => {});
  const reads: AccountReads = { workspaces: waiting, myTasks: waiting };
  const app = new AppSession(auth, reads, {} as TaskService, [keptAdds]);
  await app.start();
  return { app, auth, settled: () => keptAdds.tidy() };
}

test('only the sign-out of its own account deletes it', async () => {
  lose = { saved: false };
  await saveNew(await start());
  const { app, auth, settled } = await openApp();
  // Its own account comes back after the session ended.
  auth.emit({ id: 'user-1', email: 'one@example.test' });
  auth.emit(null);
  await settled();
  expect(entry.value).toContain('Review');
  auth.emit({ id: 'user-2', email: 'two@example.test' });
  await app.signOut();
  await settled();
  expect(entry.value).toContain('Review');
  auth.emit({ id: 'user-1', email: 'one@example.test' });
  await app.signOut();
  await settled();
  expect(entry.value).toBeNull();
  expect(posts()).toHaveLength(1);
});

test('what cannot be deleted at sign-out is overwritten', async () => {
  lose = { saved: false };
  await saveNew(await start());
  jest.spyOn(entry, 'remove').mockRejectedValue(new Error('storage'));
  await new KeptAdds(entry).forget('user-1');
  expect(entry.value).toBe('{}');
});

test('a request that does not fit its calendar or workspace is never sent', async () => {
  lose = { saved: false };
  await saveNew(await start());
  const kept = String(entry.value);
  for (const [from, to] of [
    ['"connectionId":"c-1"', '"connectionId":"c-2"'],
    ['"workspaceId":"mine"', '"workspaceId":"team"'],
    ['requestId', 'other'],
    ['Asia/Ho_Chi_Minh', 'Nowhere/Never'],
  ] as const) {
    entry.value = kept.replaceAll(from, to);
    expect(entry.value).not.toBe(kept);
    const { add, state } = await start();
    await add.tryAgain();
    expect(state()).toMatchObject({
      form: null,
      notice: { kind: 'maybeMissing' },
    });
  }
  expect(posts()).toHaveLength(1);
});

test('signing out deletes it, and is asked about before', async () => {
  lose = { saved: false };
  const app = await start();
  expect(await app.keptAdds.unsaved('user-1')).toEqual([]);
  await saveNew(app);
  expect(await app.keptAdds.unsaved('user-1')).toEqual(['calendarAddKept']);
  app.stop.abort();
  await app.keptAdds.forget('user-1');
  expect(entry.value).toBeNull();
  expect((await start()).state().form).toBeNull();
});

test('after seven days only a note without text is left', async () => {
  lose = { saved: false };
  await saveNew(await start());
  now += 7 * DAY_MS;
  expect((await start()).state().form?.unconfirmed).toBeTruthy();
  now += 1;
  await new KeptAdds(entry).tidy();
  // Only whose note it is, and where.
  expect(JSON.parse(String(entry.value))).toEqual({
    version: 2,
    accounts: { 'user-1': { adds: { mine: { note: true } } } },
  });

  const { add, settled, state } = await start();
  expect(state()).toMatchObject({
    form: null,
    notice: { kind: 'maybeMissing' },
  });
  add.dismissNotice();
  await settled();
  expect(entry.value).toBeNull();
});

test('it ends in an open app after seven days, too', async () => {
  lose = { saved: false };
  const app = await start();
  const { add, state } = app;
  await saveNew(app);
  now += 7 * DAY_MS + 1;
  await add.tryAgain();
  expect(posts()).toHaveLength(1);
  expect(state()).toMatchObject({
    form: null,
    notice: { kind: 'maybeMissing' },
  });
});

const list = (answer: FakeResponse | 'none') => {
  server.rule = ({ part }) => {
    if (part !== 'google-events') return null;
    if (answer === 'none') throw new Error('no answer');
    return answer;
  };
};

test('it ends when the server says that the workspace is closed', async () => {
  lose = { saved: false };
  await saveNew(await start());
  list(json({ error: 'text' }, 403));
  const { settled, state } = await start();
  expect(state()).toMatchObject({
    form: null,
    notice: { kind: 'maybeMissing' },
  });
  await settled();
  expect(entry.value).not.toContain('Review');
});

test('it ends when trying again shows that the workspace is closed', async () => {
  lose = { saved: false };
  await saveNew(await start());
  list('none');
  const { add, settled, state } = await start();
  list(json({ error: 'text' }, 403));
  await add.tryAgain();
  expect(state()).toMatchObject({
    form: null,
    notice: { kind: 'maybeMissing' },
  });
  await settled();
  expect(entry.value).not.toContain('Review');
});

test.each<[string, FakeResponse | 'none', string]>([
  ['no answer', 'none', 'offline'],
  ['a fault', json({}, 500), 'unavailable'],
  ['a limit', json({}, 429), 'rateLimited'],
  ['a sign-in problem', json({}, 401), 'signInAgain'],
  ['a missing step', json({ code: 'MFA_REQUIRED' }, 403), 'signInAgain'],
  ['a page in front', { status: 403, body: '<html>' }, 'unavailable'],
  ['adding that is not offered', json({}, 404), 'notOffered'],
])(
  '%s does not end it, and nothing is sent',
  async (_name, answer, problem) => {
    lose = { saved: false };
    await saveNew(await start());
    const before = entry.value;
    list(answer);
    const { add, settled, state } = await start();
    await add.tryAgain();
    expect(state().form).toMatchObject({
      draft: { title: 'Review' },
      saving: false,
      problem,
    });
    await settled();
    expect(entry.value).toBe(before);
    expect(posts()).toHaveLength(1);
  }
);

test.each([
  ['is missing from the list', []],
  ['has a new connection', [{ ...work, connectionId: 'c-2' }]],
  ['belongs to another account', [{ ...work, accountEmail: 'x@example.test' }]],
])(
  'when the calendar %s it is kept until the same one is back',
  async (_name, calendars) => {
    lose = { saved: false };
    await saveNew(await start());
    const before = entry.value;
    server.googleCalendars = calendars;
    now += 3 * DAY_MS;
    const { add, settled, state } = await start();
    await add.tryAgain();
    expect(posts()).toHaveLength(1);
    expect(state().form?.problem).toBe('calendarGone');
    await settled();
    expect(entry.value).toBe(before);

    // Back again, it waits for the person.
    server.googleCalendars = [work];
    await add.show(true);
    expect(state().form?.problem).toBeNull();
    expect(posts()).toHaveLength(1);
    await add.tryAgain();
    expect(posts()[1]).toEqual(posts()[0]);
    expect(state().notice?.kind).toBe('added');
  }
);

test('the seven days count from the first time it was stored', async () => {
  lose = { saved: false };
  await saveNew(await start());
  now += 6 * DAY_MS;
  const { add } = await start();
  lose = { saved: false };
  await add.tryAgain();
  expect(posts()).toHaveLength(2);
  server.googleCalendars = [];
  now += DAY_MS + 1;
  const { settled, state } = await start();
  expect(state()).toMatchObject({
    form: null,
    notice: { kind: 'maybeMissing' },
  });
  await settled();
  expect(entry.value).not.toContain('Review');
});

test('a refusal of the first try leaves nothing on the phone', async () => {
  server.rule = ({ method }) =>
    method === 'POST' ? json({ code: 'GOOGLE_REFUSED' }, 422) : null;
  const app = await start();
  await saveNew(app);
  await app.settled();
  expect(app.state().form?.problem).toBe('googleRefused');
  expect(entry.value).toBeNull();
});

test('a session that ended while saving keeps the event for its account', async () => {
  server.rule = ({ method }) => (method === 'POST' ? json({}, 401) : null);
  const app = await start();
  await saveNew(app);
  await app.settled();
  server.rule = () => null;

  const { add, state } = await start();
  expect(state().form).toMatchObject({
    draft: { title: 'Review' },
    unconfirmed: { calendar: { connectionId: 'c-1' } },
  });
  await add.tryAgain();
  expect(posts()[1]).toEqual(posts()[0]);
  expect(server.events).toHaveLength(1);
});

test('a session that ended while saving shows nothing to another account', async () => {
  server.rule = ({ method }) => (method === 'POST' ? json({}, 401) : null);
  const app = await start();
  await saveNew(app);
  await app.settled();
  expect((await start({ userId: 'user-2' })).state().form).toBeNull();
  expect((await start()).state().form?.unconfirmed).toBeTruthy();
});

/** An unconfirmed event that the person started to change. */
async function changing() {
  lose = { saved: false };
  const app = await start();
  await saveNew(app);
  app.add.changeUnconfirmed();
  const draft = app.state().form?.draft;
  if (!draft) throw new Error('no form');
  app.add.change({ ...draft, title: 'Changed' });
  return app;
}
const titles = () => posts().map((body) => body?.title);

test('changing keeps the earlier event until the new one is stored', async () => {
  const app = await changing();
  // Nothing sends the earlier one from the open form.
  await app.add.tryAgain();
  expect(titles()).toEqual(['Review']);
  await app.settled();
  expect(entry.value).toContain('Review');
  // Closed now, the app finds the earlier one, and only that.
  expect((await start()).state().form?.draft.title).toBe('Review');

  lose = { saved: false };
  await app.add.save();
  expect(titles()).toEqual(['Review', 'Changed']);
  expect(entry.value).toContain('Changed');
  expect(entry.value).not.toContain('Review');
  expect((await start()).state().form?.draft.title).toBe('Changed');
});

test('the earlier event stays when the new one cannot be stored', async () => {
  const app = await changing();
  entry.broken = true;
  await app.add.save();
  expect(app.state().form).toMatchObject({
    problem: 'notKept',
    unconfirmed: null,
    draft: { title: 'Changed' },
  });
  await app.add.tryAgain();
  expect(titles()).toEqual(['Review']);
  entry.broken = false;
  expect((await start()).state().form?.draft.title).toBe('Review');
});

test('discarding the changed event deletes the earlier one as well', async () => {
  const app = await changing();
  app.add.discard();
  await app.settled();
  expect(entry.value).toBeNull();
});

test('a closed workspace deletes the earlier event, not what is typed', async () => {
  const app = await changing();
  list(json({ error: 'text' }, 403));
  await app.add.show(true);
  await app.settled();
  expect(entry.value).not.toContain('Review');
  expect(app.state().form?.draft.title).toBe('Changed');
});

test('the longest text in Vietnamese comes back unchanged', async () => {
  lose = { saved: false };
  const app = await start();
  app.add.openForm(day, 'UTC');
  const draft = app.state().form?.draft;
  if (!draft) throw new Error('no form');
  const long = 'Nghị quyết "mới"\n'.repeat(700).slice(0, 9_999).concat('ệ');
  app.add.change({ ...draft, title: 'ộ'.repeat(255), description: long });
  await app.add.save();
  const { add, state } = await start();
  expect(state().form?.draft.description).toBe(long);
  await add.tryAgain();
  expect(posts()[1]).toEqual(posts()[0]);
});
