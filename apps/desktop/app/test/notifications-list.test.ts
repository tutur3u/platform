import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildTargetUrl,
  cleanNotificationText,
} from '../src/main/notifications/website.ts';
import type {
  NotificationsPage,
  NotificationsState,
} from '../src/shared/notifications/calls.ts';
import {
  CONV_ID,
  ENTITY_TASK,
  flush,
  ID_1,
  ID_2,
  ID_3,
  ID_UNKNOWN,
  MAILBOX_ID,
  makeHarness,
  rawRow,
  THREAD_ID,
  TRACK_ID,
  WS_A,
} from './notifications-harness.ts';

test('open builds fixed first-party targets from checked UUIDs; unknown type or bad UUID cannot open; invites only open their page', async () => {
  // Unit checks on target builder.
  assert.equal(
    buildTargetUrl({
      type: 'task_assigned',
      entityType: 'task',
      entityId: ENTITY_TASK,
      wsId: WS_A,
      data: { url: 'https://evil.example' },
    }),
    `https://tuturuuu.com/tasks/${WS_A}/tasks/${ENTITY_TASK}`
  );
  assert.equal(
    buildTargetUrl({
      type: 'mail_received',
      entityType: null,
      entityId: null,
      wsId: WS_A,
      data: { mailboxId: MAILBOX_ID, threadId: THREAD_ID },
    }),
    `https://tuturuuu.com/mail/personal?mailbox=${MAILBOX_ID}&thread=${THREAD_ID}`
  );
  assert.equal(
    buildTargetUrl({
      type: 'chat_message',
      entityType: 'chat_conversation',
      entityId: CONV_ID,
      wsId: WS_A,
      data: null,
    }),
    `https://tuturuuu.com/chat/${WS_A}?conversationId=${CONV_ID}`
  );
  assert.equal(
    buildTargetUrl({
      type: 'time_tracking_request_submitted',
      entityType: 'time_tracking_request',
      entityId: TRACK_ID,
      wsId: WS_A,
      data: null,
    }),
    `https://tuturuuu.com/track/${WS_A}/requests`
  );
  assert.equal(
    buildTargetUrl({
      type: 'workspace_invite',
      entityType: null,
      entityId: null,
      wsId: WS_A,
      data: {},
    }),
    'https://tuturuuu.com/personal/notifications'
  );
  // Unknown type and malformed UUIDs must never open.
  assert.equal(
    buildTargetUrl({
      type: 'unknown_future_type',
      entityType: 'task',
      entityId: ENTITY_TASK,
      wsId: WS_A,
      data: null,
    }),
    null
  );
  assert.equal(
    buildTargetUrl({
      type: 'task_assigned',
      entityType: 'task',
      entityId: '../etc/passwd',
      wsId: WS_A,
      data: null,
    }),
    null
  );

  const h = makeHarness();
  h.now.listRows = [
    rawRow({ id: ID_1, type: 'task_assigned', entity_type: 'task' }),
    rawRow({
      id: ID_2,
      type: 'unknown_kind',
      entity_type: 'task',
      entity_id: ENTITY_TASK,
    }),
    rawRow({
      id: ID_3,
      type: 'workspace_invite',
      entity_type: null,
      entity_id: null,
      data: {},
    }),
  ];
  h.settle('user-a');
  await flush();
  await flush();

  const stateRes = await h.call('state');
  assert.ok(stateRes.ok);
  const items = (stateRes.value as NotificationsState).initial?.items ?? [];
  assert.equal(items[0]?.canOpen, true);
  assert.equal(items[1]?.canOpen, false);
  assert.equal(items[2]?.canOpen, true);
  assert.equal(items[2]?.needsAction, true);

  assert.equal((await h.call('open', { id: ID_1 }, true)).ok, true);
  assert.equal(
    h.openedWeb.at(-1),
    `https://tuturuuu.com/tasks/${WS_A}/tasks/${ENTITY_TASK}`
  );
  assert.equal((await h.call('open', { id: ID_2 }, true)).ok, false);
  assert.equal((await h.call('open', { id: 'not-a-uuid' }, true)).ok, false);
  assert.equal((await h.call('open', { id: ID_UNKNOWN }, true)).ok, false);

  // Invitation opens notifications page only; only marks read, zero accept/decline calls.
  const beforeInvite = h.asked.length;
  assert.equal((await h.call('open', { id: ID_3 }, true)).ok, true);
  assert.equal(
    h.openedWeb.at(-1),
    'https://tuturuuu.com/personal/notifications'
  );
  await flush();
  const afterInvite = h.asked.slice(beforeInvite);
  assert.equal(afterInvite.length, 1);
  assert.equal(afterInvite[0]?.init.method, 'PATCH');
  assert.equal(
    afterInvite[0]?.url,
    `https://tuturuuu.com/api/v1/notifications/${ID_3}`
  );

  // Settings and website fallback links open natively.
  assert.equal((await h.call('open', { target: 'settings' }, true)).ok, true);
  assert.equal(h.openedSettings(), 1);
  assert.equal((await h.call('open', { target: 'web' }, true)).ok, true);
  assert.equal(
    h.openedWeb.at(-1),
    'https://tuturuuu.com/personal/notifications'
  );
});

test('raw data, email, entityId, entityType, actionTaken and wsId never leave main; texts are sanitized; malformed answers fail', async () => {
  assert.equal(
    cleanNotificationText('Hello \u202e\u0007world\nnext', 20),
    'Hello world next'
  );
  assert.equal(cleanNotificationText('a'.repeat(300), 10), 'aaaaaaaaaa');

  const h = makeHarness();
  h.now.listRows = [
    rawRow({
      title: 'Title\u202e\u0000Line',
      description: 'Desc\nwith\u2066bidi',
      data: { secret: 'never-expose', action_taken: 'accepted' },
      actor: { display_name: 'Alex\u202e', email: 'alex@private.example' },
    }),
  ];
  h.settle('user-a');
  await flush();
  await flush();

  const initial = h.store.initialPage();
  assert.ok(initial);
  const serialized = JSON.stringify(initial.items[0]);
  assert.doesNotMatch(serialized, /never-expose/);
  assert.doesNotMatch(serialized, /private\.example/);
  assert.doesNotMatch(serialized, /action_taken/);
  assert.doesNotMatch(serialized, /entity_id|entityId|entity_type|entityType/);
  assert.doesNotMatch(serialized, new RegExp(WS_A));
  assert.doesNotMatch(serialized, new RegExp(ENTITY_TASK));
  assert.equal(initial.items[0]?.title, 'Title Line');
  assert.equal(initial.items[0]?.description, 'Desc with bidi');
  assert.equal(initial.items[0]?.actorName, 'Alex');

  // Malformed server responses fail instead of guessing zero.
  h.now.handler = () => Response.json({ notifications: 'bad', count: '0' });
  const bad = await h.call('load', { filter: 'unread', refresh: true });
  assert.equal(bad.ok, false);
});

test('unreadByApp returns null when total > 30 and emits onUnread when only the per-app split changes', async () => {
  const h = makeHarness();
  h.now.listRows = [
    rawRow({ id: ID_1, type: 'task_assigned', entity_type: 'task' }),
    rawRow({
      id: ID_2,
      type: 'mail_received',
      entity_type: null,
      data: { mailboxId: MAILBOX_ID, threadId: THREAD_ID },
    }),
  ];
  h.now.listCount = 2;
  h.settle('user-a');
  await flush();
  await flush();
  assert.equal(h.store.unread(), 2);
  assert.deepEqual(h.store.unreadByApp(), [
    { app: 'tasks', count: 1 },
    { app: 'mail', count: 1 },
  ]);

  // Same total (2), different split (2 tasks, 0 mail) -> must fire onUnread.
  let fires = 0;
  h.store.onUnread(() => {
    fires += 1;
  });
  h.now.listRows = [
    rawRow({ id: ID_1, type: 'task_assigned', entity_type: 'task' }),
    rawRow({ id: ID_3, type: 'task_mention', entity_type: 'task' }),
  ];
  h.now.listCount = 2;
  await h.store.refresh('click');
  assert.equal(fires, 1);
  assert.deepEqual(h.store.unreadByApp(), [{ app: 'tasks', count: 2 }]);

  // Total > 30 (hasMore = true) -> unreadByApp must be null (no undercount).
  h.now.listCount = 45;
  await h.store.refresh('click');
  assert.equal(h.store.unread(), 45);
  assert.equal(h.store.unreadByApp(), null);
});

test('disjoint later page is not cached as page 1 and unreadByApp requires entries to equal total', async () => {
  const h = makeHarness();
  h.now.handler = (url) => {
    if (url.includes('offset=30'))
      return Response.json({
        notifications: [rawRow({ id: ID_2, title: 'Page 2 item' })],
        count: 31,
      });
    return Response.json({
      notifications: [rawRow({ id: ID_1, title: 'Page 1 item' })],
      count: 31,
    });
  };
  // Sign in while locked so page 1 is not in memory, then unlock via direct flag.
  h.now.isLocked = true;
  h.settle('user-a');
  await flush();
  h.now.isLocked = false;
  assert.equal(h.store.initialPage(), null);

  // Loading offset=30 without page 1 must NOT store page 2 as page 1 or set unreadByApp.
  const page2 = await h.call('load', { filter: 'unread', offset: 30 });
  assert.ok(page2.ok);
  assert.equal(
    (page2.value as NotificationsPage).items[0]?.title,
    'Page 2 item'
  );
  assert.equal(h.store.initialPage(), null);
  assert.equal(h.store.unreadByApp(), null);

  // Next load from start must fetch offset=0, not return page 2.
  const page1 = await h.call('load', { filter: 'unread', offset: 0 });
  assert.ok(page1.ok);
  assert.equal(
    (page1.value as NotificationsPage).items[0]?.title,
    'Page 1 item'
  );

  // Even when hasMore would be false, unreadByApp must stay null if entries !== total.
  h.now.handler = () =>
    Response.json({
      notifications: [rawRow({ id: ID_1 })],
      count: 5,
    });
  await h.store.refresh('click');
  assert.equal(h.store.unread(), 5);
  assert.equal(h.store.unreadByApp(), null);
});

test('the page is told to wait for a click, and says itself what is one', async () => {
  const h = makeHarness();
  h.settle('user-a');
  await flush();
  const given: unknown[] = [];
  h.store.load = async ({ byClick }) => {
    given.push(byClick);
    return 'later';
  };
  const answer = { ok: true, value: null };
  assert.deepEqual(await h.call('load', { filter: 'unread' }), answer);
  await h.call('load', { filter: 'unread', byClick: true });
  assert.deepEqual(given, [false, true]);
  const odd = await h.call('load', { filter: 'unread', byClick: 'yes' });
  assert.equal(odd.ok, false);
  assert.equal(given.length, 2);
});
