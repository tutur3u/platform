import assert from 'node:assert/strict';
import test from 'node:test';
import type { Identity } from '../src/main/identity.ts';
import { NotificationsStore } from '../src/main/notifications/store.ts';
import { buildTargetUrl } from '../src/main/notifications/website.ts';

const WS = '11111111-1111-4111-8111-111111111111';
const FIRST = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
const LATE = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2';
const ENTITY = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1';
const OTHER = 'cccccccc-cccc-4ccc-8ccc-ccccccccccc1';

/** Somebody else, nobody, and a sign-in that can't be read. */
const NO_LONGER_A = ['user-b', null, undefined] as const;
const QUERY = {
  filter: 'unread',
  wsId: null,
  offset: 0,
  refresh: true,
} as const;

const row = (id: string) => ({
  id,
  ws_id: WS,
  type: 'task_assigned',
  title: 'Sample task',
  description: null,
  data: null,
  entity_type: 'task',
  entity_id: ENTITY,
  read_at: null,
  created_at: '2026-12-26T03:00:00.000Z',
  actor: null,
});

/**
 * The person changes while the answer is on its way, and nobody has told the
 * store yet: no signInChanging, no signInSettled, no abort. Only the look at
 * the person after the answer can notice.
 */
function harness() {
  const now = {
    person: 'user-a' as string | null | undefined,
    duringAnswer: null as (() => void) | null,
    rows: [row(FIRST)],
    count: 1,
  };
  let asked = 0;
  let told = 0;
  const store = new NotificationsStore({
    webFor: () => ({
      async fetch(_url, init = {}) {
        asked += 1;
        now.duringAnswer?.();
        return init.method === 'PATCH'
          ? Response.json({ ok: true })
          : Response.json({ notifications: now.rows, count: now.count });
      },
    }),
    person: async (): Promise<Identity | null | undefined> =>
      now.person
        ? { person: now.person, session: 'sess-1' }
        : (now.person as null | undefined),
    isLocked: () => false,
    isOffline: () => false,
    hasWindow: () => true,
    isWatched: () => true,
    signIn: () => ({ endsSoon: async () => false, isThere: async () => true }),
    workspaces: () => [{ id: WS, name: 'Personal', personal: true }],
    clock: () => Date.parse('2026-12-26T04:00:00.000Z'),
  });
  store.onUnread(() => {
    told += 1;
  });
  return {
    store,
    now,
    asked: () => asked,
    told: () => told,
    signIn: async () => {
      store.signInSettled({ person: 'user-a', session: 'sess-1' });
      await settled();
    },
    /** From now on the list answers with one other row and a count of 7. */
    answerLate: (person: string | null | undefined) => {
      now.rows = [row(LATE)];
      now.count = 7;
      now.duringAnswer = () => {
        now.person = person;
      };
    },
    shown: () =>
      store.initialPage()?.items.map((item) => [item.id, item.read]) ?? null,
  };
}

async function settled() {
  for (let turn = 0; turn < 3; turn += 1)
    await new Promise((resolve) => setImmediate(resolve));
}

test('load drops the answer when the person changed on its way', async () => {
  const same = harness();
  await same.signIn();
  same.answerLate('user-a');
  const page = await same.store.load(QUERY, () => true);
  assert.ok(page && page !== 'later');
  assert.equal(page.items[0]?.id, LATE);
  assert.equal(same.store.unread(), 7);

  for (const person of NO_LONGER_A) {
    const h = harness();
    await h.signIn();
    const told = h.told();
    h.answerLate(person);
    assert.equal(await h.store.load(QUERY, () => true), null);
    assert.equal(h.asked(), 2);
    assert.equal(h.store.unread(), 1);
    assert.deepEqual(h.shown(), [[FIRST, false]]);
    assert.equal(h.store.targetFor(LATE), null);
    assert.equal(h.told(), told);
  }
});

test('markAllRead marks nothing when the person changed on its way', async () => {
  const same = harness();
  await same.signIn();
  assert.deepEqual(await same.store.markAllRead(null, () => true), {
    marked: true,
    wsId: null,
  });
  assert.equal(same.store.unread(), 0);

  for (const person of NO_LONGER_A) {
    const h = harness();
    await h.signIn();
    const told = h.told();
    h.answerLate(person);
    assert.equal(await h.store.markAllRead(null, () => true), null);
    assert.equal(h.asked(), 2);
    assert.equal(h.store.unread(), 1);
    assert.deepEqual(h.shown(), [[FIRST, false]]);
    assert.equal(h.told(), told);
  }
});

test('the quiet fetch keeps nothing when the person changed on its way', async () => {
  const same = harness();
  same.answerLate('user-a');
  await same.signIn();
  assert.equal(same.store.unread(), 7);
  assert.deepEqual(same.shown(), [[LATE, false]]);

  for (const person of NO_LONGER_A) {
    // The first look after a sign-in: memory stays empty.
    const first = harness();
    first.answerLate(person);
    await first.signIn();
    assert.equal(first.asked(), 1);
    assert.equal(first.store.unread(), null);
    assert.equal(first.store.unreadByApp(), null);
    assert.equal(first.shown(), null);
    assert.equal(first.store.targetFor(LATE), null);
    assert.equal(first.told(), 0);

    // A later look: what was there stays as it was.
    const later = harness();
    await later.signIn();
    const told = later.told();
    later.answerLate(person);
    await later.store.refresh('click');
    assert.equal(later.asked(), 2);
    assert.equal(later.store.unread(), 1);
    assert.deepEqual(later.shown(), [[FIRST, false]]);
    assert.equal(later.store.targetFor(LATE), null);
    assert.equal(later.told(), told);
  }
});

test('no link is built from an id that is not one', () => {
  const task = {
    type: 'task_assigned',
    entityType: 'task',
    entityId: ENTITY,
    wsId: WS,
    data: null,
  };
  const mail = {
    type: 'mail_received',
    entityType: null,
    entityId: null,
    wsId: WS,
    data: { mailboxId: ENTITY, threadId: OTHER },
  };
  const chat = {
    type: 'chat_message',
    entityType: 'chat_conversation',
    entityId: null,
    wsId: WS,
    data: null,
  };
  for (const good of [
    task,
    mail,
    { ...chat, data: { conversation_id: OTHER } },
    { ...chat, data: { conversationId: OTHER } },
  ])
    assert.ok(buildTargetUrl(good)?.startsWith('https://tuturuuu.com/'));

  for (const bad of ['../../other', `${OTHER}/../..`, `${OTHER}&x=1`, '']) {
    assert.equal(buildTargetUrl({ ...task, entityId: bad }), null);
    assert.equal(buildTargetUrl({ ...task, wsId: bad }), null);
    for (const data of [
      { ...mail.data, mailboxId: bad },
      { ...mail.data, threadId: bad },
    ])
      assert.equal(buildTargetUrl({ ...mail, data }), null);
    for (const data of [{ conversation_id: bad }, { conversationId: bad }])
      assert.equal(buildTargetUrl({ ...chat, data }), null);
  }
});
