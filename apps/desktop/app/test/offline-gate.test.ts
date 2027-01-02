import assert from 'node:assert/strict';
import { EventEmitter, once } from 'node:events';
import { registerHooks } from 'node:module';
import { type AddressInfo, connect, createServer, type Socket } from 'node:net';
import test, { type TestContext } from 'node:test';
import type { App, Session } from 'electron';
import { OAUTH_START_URL, UPDATE_FEED_URL } from '../src/main/config.ts';
import { PAGES_SCHEME } from '../src/main/pages/files.ts';
import { SCHEME } from '../src/main/this-mac/files.ts';
import { activeStore } from './account-store.ts';

const fake = new URL('./fake-electron.ts', import.meta.url).href;
registerHooks({
  resolve: (specifier, context, next) =>
    specifier === 'electron'
      ? { url: fake, format: 'module-typescript', shortCircuit: true }
      : next(specifier, context),
});
const electron = await import('./fake-electron.ts');
const gate = await import('../src/main/offline/gate.ts');
const { accountWeb, pageGone, pageSeen, pagesRenewed, unfinished } =
  await import('../src/main/account-renewal.ts');
const {
  patchNotificationsAt,
  putAccountAt,
  readAccountAt,
  readOpenTasks,
  Refused,
} = await import('../src/main/account-web.ts');
const { fetchNotificationsList } =
  await import('../src/main/notifications/website.ts');
const { readPicture } = await import('../src/main/profile/picture.ts');
const { askTeam } = await import('../src/main/team/web.ts');
const { readFeed } = await import('../src/main/update-notice.ts');
const { fetchBooths } = await import('../src/main/worlds/booths.ts');

const BACKEND = new URL(OAUTH_START_URL).host;
const OURS = [
  'https://tuturuuu.com/',
  'http://tuturuuu.com/',
  'wss://tuturuuu.com/live',
  'ws://meet.tuturuuu.com/',
  'https://ai.tuturuuu.com/v1',
  'https://a.b.tuturuuu.com:8443/x?y#z',
  'https://TuTuRuuu.COM/',
  'https://tuturuuu.com./',
  'https://pay.tuturuuu.com.:444/',
  'https://name:word@tuturuuu.com/',
  'https://example.org@tuturuuu.com/',
  'https:\\\\tuturuuu.com\\login',
  ' https://tuturuuu.com/ ',
  'https://tuturuuu%2Ecom/',
  'https://ｔｕｔｕｒｕｕｕ.com/',
  `https://${BACKEND}/auth/v1/token`,
  `wss://${BACKEND.toUpperCase()}:443/realtime/v1`,
];
const OTHERS = [
  'https://nottuturuuu.com/',
  'https://tuturuuu.com.example.org/',
  'https://tuturuuu.com@example.org/',
  'https://example.org/?to=https://tuturuuu.com/',
  'https://example.org/tuturuuu.com',
  'https://tuturuuu.community/',
  'https://tuturuuu.co/',
  'https://supabase.co/',
  'https://other.supabase.co/',
  `https://x.${BACKEND}/`,
  'ftp://example.org/',
  'https://192.168.1.1/',
  'https://127.0.0.1.example.org/',
  'https://localhost.example.org/',
  'http://0.0.0.0/',
  'http://[2001:db8::1]/',
  // Nobody knows what this one does.
  'other://example.org/',
];
const HERE = [
  'http://127.0.0.1:50000/api/meta',
  'http://127.1/',
  'ws://localhost:3000/',
  'http://[::1]:8080/',
  `${SCHEME}://this-mac/`,
  `${PAGES_SCHEME}://app/index.html`,
  'file:///Users/anna/a.txt',
  'about:blank',
  'devtools://devtools/bundled/x.html',
];
const NO_ADDRESS = [
  '',
  'tuturuuu.com',
  'data:text/html,https://tuturuuu.com/',
  'blob:https://tuturuuu.com/1',
];

test('it is off at first, and tells of each change once', (t) => {
  t.after(() => gate.set(false));
  assert.equal(gate.isOn(), false);
  const heard: boolean[][] = [];
  const stop = gate.onChange((isOn) => heard.push([isOn, gate.isOn()]));
  gate.set(false);
  gate.set(true);
  gate.set(true);
  gate.set(false);
  stop();
  gate.set(true);
  assert.deepEqual(heard, [
    [true, true],
    [false, false],
  ]);
});

test('what leaves this Mac is told from what stays', () => {
  for (const url of [...OURS, ...OTHERS])
    assert.equal(gate.leaves(url), true, url);
  for (const url of [...HERE, ...NO_ADDRESS])
    assert.equal(gate.leaves(url), false, url);
});

/** Every connection counts, whatever is said on it. It leads nowhere. */
async function aLine(t: TestContext) {
  const line = { port: 0, count: 0, holds: false, open: new Set<Socket>() };
  const server = createServer((socket) => {
    line.count += 1;
    line.open.add(socket);
    socket.on('error', () => {});
    socket.on('close', () => line.open.delete(socket));
    socket.on('data', () => {
      if (!line.holds) socket.end('HTTP/1.1 502 Bad Gateway\r\n\r\n');
    });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  line.port = (server.address() as AddressInfo).port;
  t.after(() => {
    gate.set(false);
    for (const socket of line.open) socket.destroy();
    server.close();
  });
  return line;
}

const cookie = (lasts = 3_600) => {
  const part = (value: object) =>
    Buffer.from(JSON.stringify(value)).toString('base64url');
  const exp = Date.now() / 1000 + lasts;
  const claims = { sub: 'anna', session_id: 'anna', exp };
  return `base64-${part({ access_token: `x.${part(claims)}.x` })}`;
};

type Ask = (
  details: { url: string },
  reply: (answer: { cancel?: boolean }) => void
) => void;

/**
 * A session with the two habits of Electron's that count here: it asks its one
 * listener, the last that was given, and then opens a connection. Each goes to
 * the line on this computer, as to a proxy, so no name is ever looked up.
 */
function aSession(port: number) {
  let ask: Ask = (_details, reply) => reply({});
  const send = (address: string, stop?: AbortSignal | null) =>
    new Promise<Response>((_answer, fail) => {
      if (stop?.aborted) return fail(stop.reason);
      const { hostname, protocol } = new URL(address);
      const isSafe = protocol === 'https:' || protocol === 'wss:';
      const socket = connect(port, '127.0.0.1', () =>
        socket.write(
          isSafe
            ? `CONNECT ${hostname}:443 HTTP/1.1\r\n\r\n`
            : `GET http://${hostname}/ HTTP/1.1\r\n\r\n`
        )
      );
      socket.on('error', fail);
      socket.on('close', () => fail(new Error('net::ERR_TUNNEL')));
      socket.resume();
      stop?.addEventListener('abort', () => {
        fail(stop.reason);
        socket.destroy();
      });
    });
  const load = async (address: string, stop?: AbortSignal | null) => {
    const { cancel } = await new Promise<{ cancel?: boolean }>((resolve) =>
      ask({ url: address }, resolve)
    );
    if (cancel) throw new Error('net::ERR_BLOCKED_BY_CLIENT');
    return send(address, stop);
  };
  const made = {
    load,
    closed: 0,
    webRequest: {
      onBeforeRequest(next: Ask) {
        ask = next;
      },
    },
    cookies: {
      get: async () => [{ name: 'sb-test-auth-token', value: cookie() }],
    },
    fetch: (address: string, init?: RequestInit) => load(address, init?.signal),
    async closeAllConnections() {
      made.closed += 1;
    },
  };
  return { made, session: made as unknown as Session };
}

const never = new AbortController().signal;
/** Everything in the main process that asks us, by its own code. */
const callersOf = (web: Session): Record<string, () => Promise<unknown>> => {
  const anna = accountWeb(activeStore(web), () => false)('anna', () => true);
  return {
    account: () => readAccountAt(anna, '/api/v1/users/me/profile'),
    // The menu of the account asks without waiting for a renewal.
    menu: () => readAccountAt(web, '/api/v1/users/me/profile'),
    number: () =>
      fetchNotificationsList(
        anna,
        { filter: 'unread', wsId: null, offset: 0 },
        [],
        () => ''
      ),
    choice: () => putAccountAt(anna, '/api/v1/example', { value: 1 }),
    notification: () =>
      patchNotificationsAt(anna, '/api/v1/notifications', { read: true }),
    tasks: () =>
      readOpenTasks(anna, {
        id: '00000000-0000-4000-8000-000000000001',
        personal: false,
      }),
    team: () => askTeam(anna, 'deployments', { limit: '1' }),
    booths: () =>
      fetchBooths((to, options) => gate.gateFetch(web, to, options)),
    picture: () =>
      readPicture(
        `https://${BACKEND}/storage/v1/object/public/avatars/anna/1.webp`,
        never
      ),
  };
};
/** These two never fail. They have an answer of their own for it. */
const QUIET: Record<string, unknown> = {
  team: 'later',
  booths: { state: 'offline' },
};

test('no caller of the main process connects while the mode is on', async (t) => {
  const line = await aLine(t);
  // Without the listener of a session, so that `gateFetch` alone is tested.
  const { session } = aSession(line.port);
  t.mock.method(electron.session, 'fromPartition', () => session);
  const callers = Object.entries(callersOf(session));

  gate.set(true);
  for (const [name, run] of callers) {
    if (name in QUIET) assert.deepEqual(await run(), QUIET[name], name);
    else
      await assert.rejects(run, (error) => {
        assert.ok(error instanceof gate.OfflineRefusal, `${name}: ${error}`);
        assert.equal(error.code, 'offline');
        // This one would mean that the website has said no.
        assert.ok(!(error instanceof Refused));
        return true;
      });
    assert.equal(line.count, 0, name);
  }
  // The line does see a caller that goes around the gate.
  await assert.rejects(session.fetch('https://tuturuuu.com/'));
  assert.equal(line.count, 1);

  gate.set(false);
  for (const [name, run] of callers) {
    const before = line.count;
    await run().catch(() => {});
    assert.ok(line.count > before, name);
  }
});

test('what is under way ends when the mode comes on, and works after it', async (t) => {
  const line = await aLine(t);
  line.holds = true;
  const { session } = aSession(line.port);
  t.mock.method(electron.session, 'fromPartition', () => session);
  const { account, menu, picture } = callersOf(session);
  assert.ok(account && menu && picture);
  const ended = [account, menu, picture].map((run) =>
    assert.rejects(run(), gate.OfflineRefusal)
  );
  while (line.count < 3) await new Promise((resolve) => setTimeout(resolve, 5));
  gate.set(true);
  await Promise.all(ended);
  while (line.open.size) await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal(line.count, 3);

  gate.set(false);
  line.holds = false;
  await assert.rejects(account(), (error) => {
    assert.ok(!(error instanceof gate.OfflineRefusal));
    return true;
  });
  assert.equal(line.count, 4);
});

test('the wish of a caller to stop still counts', async (t) => {
  const line = await aLine(t);
  line.holds = true;
  const { session } = aSession(line.port);
  const stop = new AbortController();
  const { signal } = stop;
  const asked = gate.gateFetch(session, 'https://tuturuuu.com/', { signal });
  const ended = assert.rejects(asked, /Enough/);
  stop.abort(new Error('Enough'));
  await ended;
});

test('every session has the gate, also one that is made later', async (t) => {
  const line = await aLine(t);
  const app = new EventEmitter();
  gate.guardSessions(app as unknown as App);
  const early = aSession(line.port);
  app.emit('session-created', early.session);
  // With a rule of its own, as the web pages have one for the local network.
  const ruled = aSession(line.port);
  app.emit('session-created', ruled.session);
  const heard: string[] = [];
  gate.filterRequests(ruled.session, ({ url }, reply) => {
    heard.push(url);
    reply({ cancel: url === 'https://refused.example/' });
  });

  gate.set(true);
  assert.deepEqual([early.made.closed, ruled.made.closed], [1, 1]);
  const late = aSession(line.port);
  app.emit('session-created', late.session);
  const all = [early.made, ruled.made, late.made];
  for (const { load } of all)
    for (const url of [...OURS, ...OTHERS])
      await assert.rejects(load(url), /ERR_BLOCKED_BY_CLIENT/, url);
  assert.equal(line.count, 0);
  // The rule may look a name up, so it must not even hear of them.
  assert.deepEqual(heard, []);

  // Lumen is on this Mac, and its engine too.
  for (const { load } of all)
    await assert.rejects(load('http://127.0.0.1:50000/api'), /ERR_TUNNEL/);
  assert.equal(line.count, 3);

  gate.set(false);
  for (const { load } of all)
    await assert.rejects(load('wss://tuturuuu.com/live'), /ERR_TUNNEL/);
  assert.equal(line.count, 6);
  await assert.rejects(ruled.made.load('https://refused.example/'), /BLOCKED/);
  assert.equal(line.count, 6);
});

test('the file of the updater is refused, like any other host', async (t) => {
  if (!UPDATE_FEED_URL) return t.skip('This version has no public updates');
  const line = await aLine(t);
  const { session } = aSession(line.port);
  gate.set(true);
  await assert.rejects(readFeed(session), gate.OfflineRefusal);
  assert.equal(line.count, 0);
});

test('a renewal is under way until the last account has its answer', async () => {
  const answers: ((answer: Response) => void)[] = [];
  const ask = () => {
    const site = {
      cookies: {
        // Near its end, so that the request may renew it.
        get: async () => [{ name: 'sb-test-auth-token', value: cookie(60) }],
      },
      fetch: () => new Promise<Response>((answer) => answers.push(answer)),
    };
    const web = accountWeb(activeStore(site), () => false);
    return web('anna', () => true).fetch('https://tuturuuu.com/a');
  };
  assert.equal(unfinished(), null);
  const both = [ask(), ask()];
  while (answers.length < 2) await new Promise((next) => setImmediate(next));
  const [first, second] = answers;
  assert.ok(unfinished());
  first?.(new Response('1'));
  await both[0];
  await new Promise((next) => setImmediate(next));
  assert.ok(unfinished(), 'the other account still waits for its answer');
  second?.(new Response('2'));
  await both[1];
  await new Promise((next) => setImmediate(next));
  assert.equal(unfinished(), null);
});

test('what is being saved counts until it has its answer, and a read does not', async () => {
  const answers: ((answer: Response) => void)[] = [];
  const site = {
    cookies: {
      get: async () => [{ name: 'sb-test-auth-token', value: cookie() }],
    },
    fetch: () => new Promise<Response>((answer) => answers.push(answer)),
  };
  const anna = accountWeb(activeStore(site), () => false)('anna', () => true);
  const read = readAccountAt(anna, '/api/v1/example');
  while (answers.length < 1) await new Promise((next) => setImmediate(next));
  assert.equal(unfinished(), null);
  const saved = putAccountAt(anna, '/api/v1/example', { value: 1 });
  while (answers.length < 2) await new Promise((next) => setImmediate(next));
  const last = unfinished();
  assert.ok(last);
  answers[1]?.(new Response('{}'));
  await Promise.all([last, saved]);
  assert.equal(unfinished(), null);
  answers[0]?.(new Response('{}'));
  await read;
});

test('a page that may be renewing the sign-in is waited for', async () => {
  let value: string | null = cookie(60);
  const site = {
    cookies: {
      get: async () =>
        value === null ? [] : [{ name: 'sb-test-auth-token', value }],
    },
    fetch: async () => new Response('{}'),
  };
  const store = activeStore(site).store();
  const ask = () => {
    const state = { isDone: false };
    const done = pagesRenewed(store).then(() => {
      state.isDone = true;
    });
    return { done, state };
  };
  const wait = (ms: number) => new Promise((next) => setTimeout(next, ms));
  // Without a page that could do it there is nothing to wait for.
  await pagesRenewed(store);

  const page = { store: store.key };
  pageSeen(page, true);
  const first = ask();
  await wait(50);
  assert.equal(first.state.isDone, false);
  // The cookie is gone for a moment, and then the next sign-in is there.
  value = null;
  await wait(700);
  assert.equal(first.state.isDone, false);
  value = cookie();
  await first.done;

  // With time left, with nobody signed in, and once the page is gone.
  await pagesRenewed(store);
  value = null;
  await pagesRenewed(store);
  value = cookie(60);
  const last = ask();
  await wait(50);
  assert.equal(last.state.isDone, false);
  pageGone(page);
  await last.done;
});

test('a rule that answers after the mode has come on lets nothing through', async (t) => {
  const line = await aLine(t);
  const { made, session } = aSession(line.port);
  const answers: (() => void)[] = [];
  gate.filterRequests(session, (_details, reply) => {
    answers.push(() => reply({ cancel: false }));
  });
  const away = made.load('https://tuturuuu.com/late');
  const here = made.load('http://127.0.0.1:50000/api');
  assert.equal(answers.length, 2);
  gate.set(true);
  for (const answer of answers) answer();
  await assert.rejects(away, /ERR_BLOCKED_BY_CLIENT/);
  await assert.rejects(here, /ERR_TUNNEL/);
  assert.equal(line.count, 1);
});
