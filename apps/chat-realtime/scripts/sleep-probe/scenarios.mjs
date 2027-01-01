// What the probe measures. Both leave their rooms erased.
import { setTimeout as sleep } from 'node:timers/promises';
import { createProbe, FRONT } from './client.mjs';

const FRONT_MS = 5 * 60_000;
const ALICE = 0;
const BOB = 1;
const CAROL = 2;
const DORA = 3;
const AWAY = { state: 'background', t: 'presence' };

/** The last start belongs to this very request, so the room was not running. */
const justStarted = ({ log, now }) =>
  now - log.findLast(({ kind }) => kind === 'start').at < 2_000;

/** The last alarm was no longer ago than 90 seconds and found the room not running. */
function wokenByAlarm({ log, now }) {
  const index = log.findLastIndex(({ kind }) => kind === 'alarm');
  const previous = log[index - 1];
  return (
    index > 0 &&
    now - log[index].at < 90_000 &&
    previous.kind === 'start' &&
    log[index].at - previous.at < 2_000
  );
}

/**
 * Does a room with open connections and a pending alarm sleep, and does it
 * still know and tell afterwards who is in front? And does a room that
 * everybody has left sleep, and still forget who was in front? Takes six and a
 * half minutes, with the real times.
 */
export async function runSleep(origin, secret) {
  const result = { checks: [], notes: [], slept: [] };
  const runs = await Promise.allSettled([
    watchedRooms(origin, secret, result),
    emptyRoom(origin, secret, result),
    endedTicket(origin, secret, result),
  ]);
  for (const { reason, status } of runs)
    if (status === 'rejected')
      result.checks.push({ name: `no error: ${reason}`, ok: false });
  return result;
}

/** Invented people in rooms of their own, which are erased at the end. */
async function withProbe(origin, secret, { checks, notes }, rooms, run) {
  const probe = createProbe(origin, secret);
  const startedAt = Date.now();
  const clients = [];
  const tools = {
    check: (name, ok) => checks.push({ name, ok: Boolean(ok) }),
    connect: async (...args) => {
      const client = await probe.connect(...args);
      clients.push(client);
      return client;
    },
    /** What the room did, in seconds from the start of this measurement. */
    note: (name, { alarm, front, log }) => {
      const at = (ms) => ((ms - startedAt) / 1000).toFixed(1);
      const events = log.map((entry) => `${entry.kind} ${at(entry.at)}`);
      const ends = front.map(({ until }) => at(until));
      const next = alarm === null ? 'none' : at(alarm);
      notes.push(
        `${name}: ${events.join(', ')}; ends ${ends.join(', ') || 'none'}; next alarm ${next}`
      );
    },
    probe,
  };
  try {
    await run(tools);
  } finally {
    for (const client of clients) client.close();
    for (const room of rooms) {
      const left = await probe.erase(room);
      tools.check(
        `${room} room erased`,
        left.tables === 0 && left.alarm === null
      );
    }
  }
}

const watchedRooms = (origin, secret, result) =>
  withProbe(
    origin,
    secret,
    result,
    ['conversation', 'inbox'],
    async ({ check, connect, note, probe }) => {
      const { slept } = result;
      const bob = probe.person(BOB);
      const readyFrame = (client) => client.frames.find((f) => f.t === 'ready');
      const online = (on) => (f) =>
        f.t === 'online' && f.userId === bob && f.on === on;
      const state = (value) => (f) =>
        f.t === 'presence' && f.userId === bob && f.state === value;
      const alice = await connect('conversation', ALICE);
      const aliceInbox = await connect('inbox', ALICE);
      const bobRoom = await connect('conversation', BOB);
      const bobInbox = await connect('inbox', BOB);
      const reportedAt = Date.now();
      bobRoom.send(FRONT);
      bobInbox.send(FRONT);
      await alice.next(state('foreground'));
      await aliceInbox.next(online(true));
      // Alice was told `background` when Bob joined. Only what follows counts.
      const heard = alice.frames.length;

      // In the conversation Bob says nothing more, as after a lost network. In
      // the workspace he leaves the front, which counts for five more minutes.
      // By then the tickets have ended and the room is asleep again.
      await sleep(45_000);
      const awayAt = Date.now();
      bobInbox.send(AWAY);

      await sleep(60_000);
      for (const room of ['conversation', 'inbox'])
        slept.push({
          name: `${room} room after 60 s of silence`,
          slept: justStarted(await probe.log(room)),
        });
      check('still in front for push', (await probe.inFront()).includes(bob));
      const carol = await connect('conversation', CAROL);
      const carolInbox = await connect('inbox', CAROL);
      check(
        'still in front in the conversation list',
        readyFrame(carol).present.some(
          (p) => p.userId === bob && p.state === 'foreground'
        )
      );
      check(
        'still online in the workspace list',
        readyFrame(carolInbox).online.includes(bob)
      );
      carol.close();
      carolInbox.close();

      // Workspace tickets last five minutes, so Alice renews hers in time.
      await sleep(reportedAt + 240_000 - Date.now());
      const later = await connect('inbox', ALICE);
      const ended = async (client, match, from) => {
        const wait = from + FRONT_MS + 20_000 - Date.now();
        const seen = await client.next(match, wait).then(
          () => Date.now() - from,
          () => null
        );
        result.notes.push(
          `the end arrived after ${seen === null ? 'no' : (seen / 1000).toFixed(1)} s`
        );
        // The room's clock and ours may differ a little.
        return seen !== null && seen > FRONT_MS - 2_000;
      };
      const [inRoom, inInbox] = await Promise.all([
        ended(
          alice,
          (f, index) => index >= heard && state('background')(f),
          reportedAt
        ),
        ended(later, online(false), awayAt),
      ]);
      check('the end reaches the conversation after five minutes', inRoom);
      check('the end reaches the workspace after five minutes', inInbox);
      for (const room of ['conversation', 'inbox']) {
        const seen = await probe.log(room);
        note(room, seen);
        slept.push({
          name: `${room} room until its last alarm`,
          slept: wokenByAlarm(seen),
        });
      }
      check('nobody was disconnected', alice.socket.readyState === 1);
    }
  );

/** Everybody leaves, and nobody opens the room again. */
const emptyRoom = (origin, secret, result) =>
  withProbe(
    origin,
    secret,
    result,
    ['inbox'],
    async ({ check, connect, note, probe }) => {
      const stored = ({ front }) => front.map((row) => row.user_id);
      const carol = await connect('inbox', CAROL);
      const dora = await connect('inbox', DORA);
      carol.send(FRONT);
      await dora.next((f) => f.t === 'online' && f.on);
      carol.close();
      const carolLeft = Date.now();
      await sleep(60_000);
      dora.send(FRONT);
      await sleep(1_000);
      dora.close();
      const doraLeft = Date.now();
      // Reading the log does not count as a visit: it deletes nothing.
      await sleep(carolLeft + FRONT_MS + 20_000 - Date.now());
      const between = await probe.log('inbox');
      note('empty room, between the two ends', between);
      check(
        'who is still within their five minutes stays stored',
        stored(between).includes(probe.person(DORA))
      );
      await sleep(doraLeft + FRONT_MS + 10_000 - Date.now());
      const after = await probe.log('inbox');
      note('empty room, after both ends', after);
      check(
        'an empty room forgets who was in front without a visit',
        stored(after).length === 0
      );
      check('an empty room does not wake again', after.alarm === null);
      result.slept.push({
        name: 'empty room until it forgets',
        slept: wokenByAlarm(after),
      });
    }
  );

/**
 * Only a note: a page that is in front and answers when its workspace ticket
 * ends has shown a sign of life, so its five minutes start again there.
 */
const endedTicket = (origin, secret, result) =>
  withProbe(
    origin,
    secret,
    result,
    ['inbox'],
    async ({ connect, note, probe }) => {
      const bob = await connect('inbox', BOB);
      bob.send(FRONT);
      await sleep(FRONT_MS + 20_000);
      note('ticket that ended in front', await probe.log('inbox'));
    }
  );

/**
 * Many alarms in a row: `reporters` people come to the front at once in a
 * workspace room with `size` connections, then nobody sends anything.
 */
export async function runAlarms(
  origin,
  secret,
  { size, reporters = 45, beforeReports = async () => {} }
) {
  const probe = createProbe(origin, secret);
  const clients = [];
  let failed = 0;
  try {
    const connectBy = Date.now() + 150_000;
    let next = 0;
    const connectSome = async () => {
      while (next < size && failed === 0) {
        if (Date.now() > connectBy) throw new Error('connecting took too long');
        const index = next++;
        try {
          clients[index] = await probe.connect('inbox', index);
        } catch {
          failed += 1;
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(size, 40) }, connectSome));
    if (failed) throw new Error(`${failed} connections failed`);
    let closed = 0;
    for (const client of clients) client.closed.then(() => (closed += 1));

    await beforeReports();
    await sleep(12_000);
    const before = await probe.log('inbox');
    for (const client of clients.slice(0, reporters)) client.send(FRONT);
    const missing = () => {
      let count = 0;
      for (const [index, client] of clients.entries()) {
        const told = new Set();
        for (const f of client.frames)
          if (f.t === 'online' && f.on) told.add(f.userId);
        count += reporters - (index < reporters ? 1 : 0) - told.size;
      }
      return count;
    };
    const until = Date.now() + 90_000;
    while (missing() > 0 && closed === 0 && Date.now() < until)
      await sleep(1_000);
    const after = await probe.log('inbox');
    const entries = after.log.slice(before.log.length);
    return {
      alarms: entries.filter(({ kind }) => kind === 'alarm').map((e) => e.at),
      closed,
      missing: missing(),
      size,
      starts: entries.filter(({ kind }) => kind === 'start').length,
    };
  } finally {
    for (const client of clients) client?.close();
    const left = await probe.erase('inbox');
    if (left.tables !== 0 || left.alarm !== null)
      console.log('FAIL the room was not erased');
  }
}
