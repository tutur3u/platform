// Who counts as online or in front, on rooms whose times are cut to seconds:
// 5 s in the workspace room and 30 s in a conversation instead of 5 minutes.
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { startCfViteWorker } from '../../../scripts/ci/cf-vite-worker.mjs';
import {
  ALICE,
  BOB,
  messageEvent,
  openSocket,
  publish,
  SECRET,
  subscribeTicket,
  WS,
} from './runtime-client.mjs';

const CAROL = '00000000-0000-4000-8000-000000000003';
const DORA = '00000000-0000-4000-8000-000000000004';
const FRONT = { state: 'foreground', t: 'presence' };
const AWAY = { state: 'background', t: 'presence' };
const seconds = () => Math.floor(Date.now() / 1000);
let server;

// Mostly waiting, each in a room of its own, so they run side by side.
describe('presence', { concurrency: true }, () => {
  before(async () => {
    server = await startCfViteWorker({
      mode: 'source',
      root: fileURLToPath(
        new URL('./fixtures/short-presence/', import.meta.url)
      ),
      secrets: {
        CHAT_REALTIME_STOPPED: 'false',
        CHAT_REALTIME_TOKEN_SECRET: SECRET,
      },
    });
  });
  after(() => server?.close());

  /** A workspace or conversation of its own for one test. */
  function room(index) {
    const wsId = `00000000-0000-4000-8000-0000000001${index}`;
    const conversationId = `00000000-0000-4000-8000-0000000002${index}`;
    const name = encodeURIComponent(`${WS}:${conversationId}`);
    const ticket = (userId, extra) =>
      subscribeTicket({
        conversationId,
        room: 'conversation',
        userId,
        ...extra,
      });
    return {
      inbox: async (userId) =>
        openSocket(server.origin, await subscribeTicket({ userId, wsId })),
      async join(userId, extra) {
        return openSocket(server.origin, await ticket(userId, extra));
      },
      async foreground() {
        const event = messageEvent('message.created', { conversationId });
        return (await (await publish(server, event)).json()).foregroundUserIds;
      },
      async wake() {
        const response = await server.fetch(`/fixture/wake?room=${name}`);
        assert.equal(response.status, 204);
      },
      most: async () =>
        (await server.fetch(`/fixture/most?room=${name}`)).json(),
      stored: async () =>
        (await server.fetch(`/fixture/stored?room=${wsId}`)).json(),
    };
  }

  /** Asks only the storage; nobody connects to the room. */
  async function forgotten(stored) {
    for (let index = 0; index < 30; index += 1) {
      const { alarm, users } = await stored();
      if (users.length === 0) return alarm;
      await sleep(500);
    }
    assert.fail('somebody is still stored');
  }

  const online = (client, userId = BOB) =>
    client.frames
      .filter((f) => f.t === 'online' && f.userId === userId)
      .map((f) => f.on);
  const states = (client, userId = BOB) =>
    client.frames
      .filter((f) => f.t === 'presence' && f.userId === userId)
      .map((f) => f.state);

  test('online follows pages in front, not connections', async () => {
    const { inbox } = room('01');
    const alice = await inbox(ALICE);
    const hidden = await inbox(BOB);
    hidden.send(AWAY);
    await sleep(300);
    const other = await inbox(CAROL);
    assert.deepEqual(other.frames.find((f) => f.t === 'ready').online, []);
    assert.deepEqual(online(alice), []);

    const first = await inbox(BOB);
    const second = await inbox(BOB);
    first.send(FRONT);
    second.send(FRONT);
    await alice.next(() => online(alice).length === 1);
    const later = await inbox(CAROL);
    assert.deepEqual(later.frames.find((f) => f.t === 'ready').online, [BOB]);
    first.send(AWAY);
    // Still there while the other page keeps saying so.
    for (let index = 0; index < 5; index += 1) {
      await sleep(1_200);
      second.send(FRONT);
    }
    await sleep(100);
    assert.deepEqual(online(alice), [true]);

    // The last one closes: a short grace, then off for everyone.
    second.close();
    const closedAt = Date.now();
    await alice.next(() => online(alice).length === 2, 15_000);
    const grace = Date.now() - closedAt;
    assert.deepEqual(online(alice), [true, false]);
    assert.ok(grace > 4_500 && grace < 12_000, `grace of ${grace} ms`);
    await other.next(() => online(other).length === 2);
    assert.deepEqual(online(other), [true, false]);
    for (const client of [alice, hidden, other, later]) client.close();
  });

  test('changing tabs or reconnecting does not flicker', async () => {
    const { inbox } = room('02');
    const alice = await inbox(ALICE);
    let bob = await inbox(BOB);
    bob.send(FRONT);
    await alice.next(() => online(alice).length === 1);
    for (let index = 0; index < 2; index += 1) {
      await sleep(500);
      bob.send(AWAY);
      await sleep(1_500);
      bob.send(FRONT);
      await sleep(500);
      bob.close();
      await sleep(1_000);
      bob = await inbox(BOB);
      bob.send(FRONT);
    }
    await sleep(100);
    assert.deepEqual(online(alice), [true]);

    // The connection stays open, but nothing more is heard from it.
    await alice.next(() => online(alice).length === 2, 15_000);
    assert.deepEqual(online(alice), [true, false]);
    bob.send(FRONT);
    await alice.next(() => online(alice).length === 3);
    for (const client of [alice, bob]) client.close();
  });

  test('a ticket that ends leaves the state of the other page', async () => {
    const { foreground, join } = room('03');
    const alice = await join(ALICE);
    const short = () => ({ exp: seconds() + 8, iat: seconds() });
    const [stays, bobEnds] = [await join(BOB), await join(BOB, short())];
    const [front, carolEnds] = [await join(CAROL), await join(CAROL, short())];
    bobEnds.send(FRONT);
    carolEnds.send(FRONT);
    front.send(FRONT);
    await alice.next(() => states(alice, CAROL).includes('foreground'));
    await alice.next(() => states(alice).includes('foreground'));
    assert.deepEqual((await foreground()).sort(), [BOB, CAROL]);

    for (const client of [bobEnds, carolEnds])
      await client.next((f) => f.t === 'expired', 20_000);
    assert.deepEqual(await foreground(), [CAROL]);
    await stays.next((f) => f.event?.type === 'message.created');
    for (const client of [bobEnds, carolEnds])
      assert.equal((await client.closed).code, 4001);
    await alice.next(() => states(alice).length === 3, 15_000);
    assert.deepEqual(states(alice), ['background', 'foreground', 'background']);
    assert.deepEqual(states(alice, CAROL), ['background', 'foreground']);
    for (const client of [alice, stays, front]) client.close();
  });

  test('a room that wakes keeps the state and still ends it in time', async () => {
    const { foreground, join, wake } = room('04');
    const alice = await join(ALICE);
    const bob = await join(BOB);
    bob.send(FRONT);
    await alice.next(() => states(alice).includes('foreground'));
    await wake();
    assert.deepEqual(await foreground(), [BOB]);
    bob.send(AWAY);
    await alice.next(() => states(alice).length === 3);
    const saidAt = Date.now();
    bob.send(FRONT);
    await alice.next(() => states(alice).length === 4);

    // Woken again, and no sign of life from Bob, who is still connected.
    await wake();
    await alice.next(() => states(alice).length === 5, 50_000);
    const lasted = Date.now() - saidAt;
    assert.ok(lasted > 29_000 && lasted < 45_000, `lasted ${lasted} ms`);
    assert.deepEqual(states(alice), [
      'background',
      'foreground',
      'background',
      'foreground',
      'background',
    ]);
    assert.deepEqual(await foreground(), []);
    for (const client of [alice, bob]) client.close();
  });

  test('typing cannot hold presence back, and a late change still arrives', async () => {
    const { join } = room('05');
    const alice = await join(ALICE);
    const bob = await join(BOB);
    const carol = await join(CAROL);
    bob.send(FRONT);
    await alice.next(() => states(alice).includes('foreground'));
    for (let index = 0; index < 18; index += 1) {
      carol.send({ on: true, t: 'typing' });
      if (index < 5) bob.send({ on: true, t: 'typing' });
    }
    bob.send(AWAY);
    await alice.next(() => states(alice).at(-1) === 'background');

    // Now use up the presence budget itself.
    for (let index = 0; index < 8; index += 1) {
      bob.send(index % 2 ? AWAY : FRONT);
    }
    const dora = await join(DORA);
    for (let index = 0; index < 19; index += 1)
      dora.send(index % 2 ? AWAY : FRONT);
    bob.send(FRONT);
    bob.send(AWAY);
    const total = () => alice.frames.filter((f) => f.t === 'presence').length;
    await alice.next(() => total() >= 19);
    await sleep(300);
    const seen = total();
    assert.ok(seen <= 19, `${seen} changes in one window`);

    // A newcomer starts from what the others know and hears the rest with them.
    const erin = await join('00000000-0000-4000-8000-000000000005');
    const { present } = erin.frames.find((f) => f.t === 'ready');
    const known = (userId) => [
      present.find((p) => p.userId === userId).state,
      ...states(erin, userId),
    ];
    assert.equal(known(BOB)[0], states(alice).at(-1));
    assert.equal(known(DORA)[0], states(alice, DORA).at(-1));
    for (const client of [alice, erin])
      await client.next(
        () =>
          states(alice).at(-1) === 'background' &&
          states(alice, DORA).at(-1) === 'foreground' &&
          known(BOB).at(-1) === 'background' &&
          known(DORA).at(-1) === 'foreground',
        15_000
      );
    for (const client of [alice, bob, carol, dora, erin]) client.close();
  });

  test('a large room tells everybody a few changes at a time', async () => {
    const { join, most } = room('07');
    const alice = await join(ALICE);
    const people = Array.from(
      { length: 25 },
      (_, index) => `00000000-0000-4000-8000-0000000001${10 + index}`
    );
    // Four pages each. Their arrival alone uses up the first window.
    const pages = [];
    for (let page = 0; page < 4; page += 1)
      pages.push(await Promise.all(people.map((userId) => join(userId))));
    for (const page of pages[0]) page.send(FRONT);
    const told = () =>
      people.filter((userId) => states(alice, userId).includes('foreground'));
    await alice.next(() => told().length === people.length, 45_000);
    const together = await most();
    assert.ok(together <= 2, `${together} changes in one go`);
    for (const client of [alice, ...pages.flat()]) client.close();
  });

  test('an empty room forgets who was in front without a new visit', async () => {
    const { inbox, stored } = room('08');
    const bob = await inbox(BOB);
    bob.send(FRONT);
    await sleep(2_000);
    bob.close();
    await sleep(500);
    const left = await stored();
    assert.deepEqual(left.users, [BOB]);
    assert.notEqual(left.alarm, null);
    // Afterwards nothing wakes the room again.
    assert.equal(await forgotten(stored), null);
  });

  test('only those whose time is over are forgotten', async () => {
    const { inbox, stored } = room('09');
    const bob = await inbox(BOB);
    const carol = await inbox(CAROL);
    bob.send(FRONT);
    carol.send(FRONT);
    await sleep(500);
    bob.close();
    for (let index = 0; index < 5; index += 1) {
      await sleep(1_500);
      carol.send(FRONT);
    }
    // Bob's five seconds are over. Carol is in front, then within her own.
    await sleep(300);
    assert.deepEqual((await stored()).users, [CAROL]);
    carol.close();
    await sleep(3_000);
    assert.deepEqual((await stored()).users, [CAROL]);
    assert.equal(await forgotten(stored), null);
  });

  test('frames on a connection the room has closed do not count', async () => {
    const { join } = room('06');
    const alice = await join(ALICE);
    const bob = await join(BOB);
    bob.send({ on: false, t: 'typing' });
    await alice.next((f) => f.t === 'typing');
    // The fixture closes the connection, then hands the room one more frame.
    bob.socket.send('fixture:late-typing');
    assert.equal((await bob.closed).code, 4003);
    await sleep(500);
    const typing = alice.frames.filter((f) => f.t === 'typing');
    assert.deepEqual(
      typing.map((f) => f.on),
      [false]
    );
    alice.close();
  });
});
