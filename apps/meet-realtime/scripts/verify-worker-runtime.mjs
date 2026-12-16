import assert from 'node:assert/strict';
import { createHmac, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createTestHarness } from 'wrangler';
import { testCollaborationAccess } from './verify-collaboration-access.mjs';

const configPath =
  process.env.MEET_REALTIME_TEST_CONFIG ??
  fileURLToPath(new URL('../wrangler.jsonc', import.meta.url));
if (process.env.MEET_REALTIME_TEST_CONFIG) {
  const config = JSON.parse(readFileSync(configPath, 'utf8'));
  assert.equal(config.name, 'tuturuuu-meet-realtime');
  assert.equal(config.compatibility_date, '2026-06-20');
  assert.ok(config.compatibility_flags.includes('nodejs_compat'));
  assert.ok(
    config.compatibility_flags.includes('global_fetch_strictly_public'),
    'Realtime checkpoints must reach the platform Worker route'
  );
  assert.deepEqual(config.durable_objects.bindings, [
    { name: 'CHANNEL_ROOM', class_name: 'ChannelRoomDurableObject' },
    {
      name: 'COLLABORATION_ROOM',
      class_name: 'CollaborationRoomDurableObject',
    },
    {
      name: 'WHITEBOARD_ROOM',
      class_name: 'WhiteboardRoomDurableObject',
    },
    { name: 'MEET_ROOM', class_name: 'MeetRoomDurableObject' },
  ]);
  assert.deepEqual(config.migrations, [
    { tag: 'v1', new_sqlite_classes: ['MeetRoomDurableObject'] },
    {
      tag: 'v2-collaboration',
      new_sqlite_classes: ['CollaborationRoomDurableObject'],
    },
    { tag: 'v3-channels', new_sqlite_classes: ['ChannelRoomDurableObject'] },
    {
      tag: 'v4-whiteboard',
      new_sqlite_classes: ['WhiteboardRoomDurableObject'],
    },
  ]);
}
const secret = randomUUID() + randomUUID();
const protectedWorkspace = randomUUID();
function signRoomToken(claims) {
  const encoded = Buffer.from(JSON.stringify(claims)).toString('base64url');
  const signature = createHmac('sha256', secret)
    .update(encoded)
    .digest('base64url');
  return `${encoded}.${signature}`;
}

function createRuntimeHarness(vars = {}) {
  return createTestHarness({
    workers: [
      {
        configPath,
        vars: { PLATFORM_API_BASE_URL: 'http://127.0.0.1:1', ...vars },
        secrets: {
          MEET_REALTIME_TOKEN_SECRET: secret,
          MEET_AI_PROTECTED_WORKSPACE_IDS: protectedWorkspace,
          CLOUDFLARE_REALTIME_APP_ID: 'disposable-unused-fixture',
          CLOUDFLARE_REALTIME_APP_SECRET: 'disposable-unused-fixture',
          CLOUDFLARE_TURN_KEY_ID: 'disposable-unused-fixture',
          CLOUDFLARE_TURN_API_TOKEN: 'disposable-unused-fixture',
        },
      },
    ],
  });
}

const server = createRuntimeHarness();
const origin = 'https://tuturuuu.com';
before(async () => {
  await server.listen();
});
after(async () => {
  await server.close();
});

test('serves complete health and rejects invalid credentials before room dispatch', async () => {
  const response = await server.fetch('/health');
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    ok: true,
    maxRoomDurationSeconds: 604800,
  });
  assert.equal(response.headers.get('Cache-Control'), 'no-store');
  const nonUpgrade = await server.fetch('/realtime', {
    headers: { Origin: 'https://tuturuuu.com' },
  });
  assert.equal(nonUpgrade.status, 426);
  await nonUpgrade.text();
  for (const path of [
    '/room-state',
    '/channels/document',
    '/collaboration/checkpoint',
  ]) {
    const denied = await server.fetch(path);
    assert.equal(denied.status, 401, path);
    await denied.text();
  }
});

test('dispatches a signed isolated room read to the real SQLite Durable Object', async () => {
  const wsId = randomUUID();
  const meetingId = randomUUID();
  const token = signRoomToken({
    wsId,
    meetingId,
    roomId: `${wsId}:${meetingId}`,
    userId: randomUUID(),
    role: 'host',
    limits: {},
    scopes: [],
    mode: 'call',
    admission: 'open',
    exp: Math.floor(Date.now() / 1000) + 60,
  });
  const response = await server.fetch('/room-state', {
    headers: {
      Authorization: `Bearer ${token}`,
      Origin: origin,
    },
  });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'private, no-store');
  const state = await response.json();
  assert.equal(state.ended, false);
  assert.equal(state.lifecycleVersion, 0);
  assert.deepEqual(state.settings, { shareNotes: false });
});

testCollaborationAccess(server, signRoomToken, origin);

test(
  'S5 admits 50 guests who follow, vote and answer in one SQLite room',
  {
    timeout: 60_000,
  },
  async (t) => {
    const count = 50;
    const wsId = randomUUID();
    const meetingId = randomUUID();
    const roomId = `${wsId}:${meetingId}`;
    const sockets = new Set();
    t.after(() => {
      for (const socket of sockets) socket.close();
    });
    function identity(guest) {
      const userId = randomUUID();
      const claims = {
        wsId,
        meetingId,
        roomId,
        userId,
        accountId: userId,
        role: guest ? 'speaker' : 'host',
        limits: { maxParticipants: 60, maxPublishers: 60, maxViewers: 60 },
        mode: 'call',
        meetingApp: 'meet',
        admission: guest ? 'lobby' : 'open',
        ...(guest ? { guest: true, guestTurnstileVerified: true } : {}),
        exp: Math.floor(Date.now() / 1000) + 120,
      };
      return {
        userId,
        socketToken: signRoomToken({ ...claims, scopes: ['presence'] }),
        serviceToken: signRoomToken({ ...claims, scopes: ['meet:server'] }),
      };
    }
    async function connect(actor) {
      const response = await server.fetch(
        `/realtime?presenceDelta=1&token=${actor.socketToken}`,
        { headers: { Origin: origin, Upgrade: 'websocket' } }
      );
      assert.equal(response.status, 101);
      const socket = response.webSocket;
      assert.ok(socket);
      sockets.add(socket);
      const frames = [];
      const counts = new Map();
      let largestFrame = 0;
      let waiter;
      socket.addEventListener('message', ({ data }) => {
        largestFrame = Math.max(largestFrame, Buffer.byteLength(data));
        const frame = JSON.parse(data);
        const key = frame.requestId ? `${frame.type}:reply` : frame.type;
        counts.set(key, (counts.get(key) ?? 0) + 1);
        // Keep only the newest frame per type. Replies are matched as they arrive.
        const index = frames.findIndex((entry) => entry.type === frame.type);
        if (index === -1) frames.push(frame);
        else frames[index] = frame;
        if (waiter?.matches(frame)) waiter.resolve(frame);
      });
      socket.accept();
      return {
        ...actor,
        send: (frame) => socket.send(JSON.stringify(frame)),
        counts,
        largestFrame: () => largestFrame,
        async waitFor(matches, label, { next = false } = {}) {
          const existing = next ? undefined : frames.find(matches);
          if (existing) return existing;
          const { promise, resolve, reject } = Promise.withResolvers();
          waiter = { matches, resolve };
          const timer = setTimeout(
            () => reject(new Error(`Missing ${label}`)),
            5000
          );
          try {
            return await promise;
          } finally {
            clearTimeout(timer);
            waiter = undefined;
          }
        },
      };
    }
    async function command(actor, action) {
      const response = await server.fetch('/room-service', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${actor.serviceToken}`,
          'Content-Type': 'application/json',
          Origin: origin,
        },
        body: JSON.stringify(action),
      });
      assert.equal(response.status, 200, action.action);
      return response.json();
    }
    function reply(peer, frame, type) {
      const pending = peer.waitFor(
        (message) =>
          message.type === type && message.requestId === frame.requestId,
        frame.type
      );
      peer.send(frame);
      return pending;
    }

    const host = await connect(identity(false));
    await host.waitFor((frame) => frame.type === 'ready', 'host ready');
    await reply(
      host,
      {
        type: 'room.settings.update',
        requestId: 'open-admission',
        settings: { allowAnonymousGuests: true, skipLobby: true },
      },
      'room.settings'
    );
    const guests = await Promise.all(
      Array.from({ length: count }, () => connect(identity(true)))
    );
    for (const guest of guests) {
      const ready = await guest.waitFor(
        (frame) => frame.type === 'ready',
        'guest ready'
      );
      assert.equal(ready.admission, 'admitted');
    }

    host.send({
      type: 'navigation.request',
      requestId: 'follow-host',
      mode: 'follow',
      targets: 'everyone',
      view: { surface: 'programming' },
    });
    await Promise.all(
      guests.map(async (guest) => {
        const navigation = await guest.waitFor(
          (frame) => frame.type === 'navigation',
          'follow'
        );
        assert.equal(navigation.mode, 'follow');
        assert.equal(navigation.from, host.userId);
        guest.send({
          type: 'presence.update',
          followingUserId: host.userId,
          media: {
            audioEnabled: false,
            videoEnabled: false,
            screenEnabled: false,
          },
        });
      })
    );

    const { pollId } = await command(host, {
      action: 'poll.create',
      definition: {
        type: 'single_choice',
        question: 'Pick one',
        options: ['A', 'B'],
      },
      anonymous: true,
    });
    await command(host, { action: 'poll.launch', pollId });
    const { polls } = await command(host, { action: 'poll.list' });
    const optionId = polls[0].options[0].id;
    await Promise.all(
      guests.map((guest) =>
        command(guest, {
          action: 'poll.vote',
          pollId,
          response: { type: 'single_choice', optionId },
        })
      )
    );
    const poll = (await command(host, { action: 'poll.list' })).polls[0];
    assert.equal(poll.results.responseCount, count);
    assert.deepEqual(poll.results.tally, [
      { label: 'A', count },
      { label: 'B', count: 0 },
    ]);

    const asked = await reply(
      host,
      { type: 'qa.ask', requestId: 'ask', text: 'Ready?' },
      'qa.snapshot'
    );
    const questionId = asked.snapshot.questions[0].id;
    await Promise.all(
      guests.map((guest) =>
        guest.waitFor(
          (frame) => frame.type === 'qa.snapshot' && !frame.requestId,
          'shared Q&A question'
        )
      )
    );
    await Promise.all(
      guests.map((guest) =>
        reply(
          guest,
          {
            type: 'qa.upvote',
            requestId: 'vote',
            questionId,
            upvoted: true,
          },
          'qa.snapshot'
        )
      )
    );
    await Promise.all(
      guests.map(async (guest) => {
        await guest.waitFor(
          (frame) =>
            frame.type === 'qa.snapshot' &&
            !frame.requestId &&
            frame.snapshot.questions[0]?.upvoteCount === count,
          'final shared Q&A tally'
        );
        assert.equal(guest.counts.get('qa.snapshot:reply'), 1);
        assert.ok(
          guest.counts.get('qa.snapshot') <= 12,
          'Q&A broadcasts must coalesce'
        );
      })
    );

    await command(host, {
      action: 'arena.setup',
      board: {
        title: 'One-room quiz',
        categories: ['Basics'],
        tierPoints: [100],
        tiles: [
          {
            categoryIndex: 0,
            tierIndex: 0,
            question: {
              type: 'open_text',
              question: 'Two plus two?',
              acceptedAnswers: ['four'],
            },
          },
        ],
      },
      config: { answerMode: 'all_answer', playMode: 'individual' },
    });
    const {
      tiles: [tile],
    } = await command(host, { action: 'arena.state' });
    await command(host, { action: 'arena.pickTile', tileId: tile.id });
    await Promise.all(
      guests.map((guest) =>
        command(guest, {
          action: 'arena.answer',
          tileId: tile.id,
          answer: { text: 'four' },
        })
      )
    );
    await command(host, { action: 'arena.revealTile', tileId: tile.id });
    const arena = await command(host, { action: 'arena.state' });
    assert.equal(arena.tiles[0].answers.length, count);
    assert.equal(
      arena.players.filter((player) => player.score === 100).length,
      count
    );

    await server.getWorker().evictDurableObject('MEET_ROOM', {
      name: roomId,
      webSockets: 'hibernate',
    });
    const restoredPoll = (await command(host, { action: 'poll.list' }))
      .polls[0];
    assert.deepEqual(restoredPoll.results, poll.results);
    const restoredArena = await command(host, { action: 'arena.state' });
    assert.deepEqual(restoredArena.tiles[0].answers, arena.tiles[0].answers);
    const restoredQa = await reply(
      host,
      { type: 'qa.read', requestId: 'read-after-hibernation' },
      'qa.snapshot'
    );
    assert.equal(restoredQa.snapshot.questions[0].upvoteCount, count);
    const pendingPresence = host.waitFor(
      (frame) => frame.type === 'presence',
      'full presence',
      { next: true }
    );
    host.send({ type: 'presence.resync' });
    const { presence } = await pendingPresence;
    assert.equal(presence.length, count + 1);
    assert.deepEqual(
      new Set(
        presence
          .filter(
            (person) => person.guest && person.followingUserId === host.userId
          )
          .map((person) => person.userId)
      ),
      new Set(guests.map((guest) => guest.userId))
    );
    const stateBytes = Buffer.byteLength(
      JSON.stringify([
        presence,
        restoredPoll,
        restoredQa.snapshot,
        restoredArena,
      ])
    );
    assert.ok(stateBytes < 64 * 1024, 'oversized room state projections');
    for (const guest of guests) {
      assert.equal(guest.counts.get('error') ?? 0, 0);
      assert.equal(guest.counts.get('navigation'), 1);
      assert.equal(guest.counts.get('polls.changed'), 1);
      assert.equal(guest.counts.get('quizArena.changed'), 3);
      assert.ok(
        (guest.counts.get('presence.delta') ?? 0) <= 24,
        'presence updates must batch'
      );
      assert.ok(guest.largestFrame() < 64 * 1024, 'oversized realtime frame');
    }
    t.diagnostic(
      `Guests: ${count}; poll votes: ${poll.results.responseCount}; Q&A votes: ${count}; quiz answers: ${arena.tiles[0].answers.length}; restored projection bytes: ${stateBytes}; max guest frame bytes: ${Math.max(...guests.map((guest) => guest.largestFrame()))}; max shared Q&A frames per guest: ${Math.max(...guests.map((guest) => guest.counts.get('qa.snapshot')))}; max presence deltas per guest: ${Math.max(...guests.map((guest) => guest.counts.get('presence.delta') ?? 0))}`
    );
  }
);

function roomTicket({
  wsId = randomUUID(),
  meetingId = randomUUID(),
  role = 'host',
  notesSharing = false,
} = {}) {
  return signRoomToken({
    wsId,
    meetingId,
    roomId: `${wsId}:${meetingId}`,
    userId: randomUUID(),
    role,
    limits: {},
    scopes: notesSharing ? ['meet:notes-sharing'] : [],
    mode: 'call',
    admission: 'open',
    exp: Math.floor(Date.now() / 1000) + (notesSharing ? 30 : 60),
  });
}

function setAfterMeetingSharing(harness, ticket, shareNotesAfterMeeting) {
  return harness.fetch('/room-state', {
    method: 'PATCH',
    headers: {
      Authorization: `Bearer ${ticket}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ shareNotesAfterMeeting }),
  });
}

test('a paid-and-staff realtime worker persists a host’s after-meeting sharing change', async (t) => {
  const paid = createRuntimeHarness({ MEET_AI_DISABLED: 'false' });
  t.after(() => paid.close());
  await paid.listen();

  const ticket = roomTicket({ notesSharing: true });
  const update = await setAfterMeetingSharing(paid, ticket, true);
  assert.equal(update.status, 200);
  assert.equal((await update.json()).settings.shareNotesAfterMeeting, true);

  const saved = await paid.fetch('/room-state', {
    headers: { Authorization: `Bearer ${ticket}` },
  });
  assert.equal(saved.status, 200);
  assert.equal((await saved.json()).settings.shareNotesAfterMeeting, true);

  for (const restricted of [
    roomTicket({ role: 'speaker' }),
    roomTicket({ wsId: protectedWorkspace, notesSharing: true }),
    roomTicket(),
  ]) {
    const refused = await setAfterMeetingSharing(paid, restricted, true);
    assert.equal(refused.status, 403);
    await refused.text();
  }

  const disable = await setAfterMeetingSharing(paid, ticket, false);
  assert.equal(disable.status, 200);
  assert.equal((await disable.json()).settings.shareNotesAfterMeeting, false);
});

// The source config ships the kill switch off. A contained MEET_AI_RELEASE
// holds the Worker by deploying it with MEET_AI_DISABLED "true", the value
// this harness sets.
test('the held production config refuses after-meeting sharing even with a scoped host ticket', async (t) => {
  const held = createRuntimeHarness({ MEET_AI_DISABLED: 'true' });
  t.after(() => held.close());
  await held.listen();

  const ticket = roomTicket({ notesSharing: true });
  const enable = await setAfterMeetingSharing(held, ticket, true);
  assert.equal(enable.status, 403);
  assert.equal((await enable.json()).code, 'MEET_AI_WORKSPACE_NOT_ENABLED');

  const disable = await setAfterMeetingSharing(held, ticket, false);
  assert.equal(disable.status, 200);
  assert.equal((await disable.json()).settings.shareNotesAfterMeeting, false);
});
