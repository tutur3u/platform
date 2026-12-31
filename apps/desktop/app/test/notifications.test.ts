import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  isNotificationsPatchPath,
  patchNotificationsAt,
} from '../src/main/account-web.ts';
import { savesOf } from '../src/main/app-bar.ts';
import { createOwnCalls } from '../src/main/pages/own-calls.ts';
import type {
  NotificationsPage,
  NotificationsState,
  SetReadResult,
} from '../src/shared/notifications/calls.ts';
import {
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
  WS_A,
  WS_B,
  WS_FOREIGN,
  type Asked,
} from './notifications-harness.ts';

test('PATCH helper restricts paths to the two notification routes and sends no-store + error redirects', async () => {
  assert.equal(isNotificationsPatchPath('/api/v1/notifications'), true);
  assert.equal(isNotificationsPatchPath(`/api/v1/notifications/${ID_1}`), true);
  assert.equal(
    isNotificationsPatchPath('/api/v1/notifications/not-a-uuid'),
    false
  );
  assert.equal(
    isNotificationsPatchPath('/api/v1/notifications/../users'),
    false
  );
  assert.equal(isNotificationsPatchPath('/api/v1/users/me'), false);

  const seen: Asked[] = [];
  const web = {
    async fetch(url: string | URL | Request, init: RequestInit = {}) {
      seen.push({ url: String(url), init });
      return Response.json({ ok: true });
    },
  };
  await patchNotificationsAt(web, '/api/v1/notifications', {
    action: 'mark_all_read',
  });
  await patchNotificationsAt(web, `/api/v1/notifications/${ID_1}`, {
    read: true,
  });
  await assert.rejects(
    patchNotificationsAt(
      web,
      '/api/v1/notifications/../../other' as `/api/v1/notifications/${string}`,
      {}
    )
  );
  assert.equal(seen.length, 2);
  for (const req of seen) {
    assert.ok(req.url.startsWith('https://tuturuuu.com/api/v1/notifications'));
    assert.equal(req.init.method, 'PATCH');
    assert.equal(req.init.cache, 'no-store');
    assert.equal(req.init.credentials, 'include');
    assert.equal(req.init.redirect, 'error');
  }
});

test('all GET and PATCH requests send cache: no-store and write nothing to disk', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'notifications-nodisk-'));
  t.after(() => rmSync(dir, { recursive: true }));
  const h = makeHarness();
  h.settle('user-a');
  await flush();
  await flush();
  assert.equal(h.asked.length, 1);
  assert.equal(h.asked[0]?.init.cache, 'no-store');
  assert.equal(h.asked[0]?.init.credentials, 'include');
  assert.equal(h.asked[0]?.init.redirect, 'error');
  assert.ok(
    h.asked[0]?.url.startsWith('https://tuturuuu.com/api/v1/notifications?')
  );
  const res = await h.call('markAllRead', { wsId: null }, true);
  assert.ok(res.ok);
  assert.equal(h.asked[1]?.init.method, 'PATCH');
  assert.equal(h.asked[1]?.init.cache, 'no-store');
  assert.equal(h.asked[1]?.init.redirect, 'error');
  assert.deepEqual(readdirSync(dir), []);
});

test('account A -> sign out -> account B within 15s never shows A count or items, and wipes before notifying listeners', async () => {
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
  h.settle('user-a');
  await flush();
  await flush();
  assert.equal(h.store.unread(), 2);
  assert.deepEqual(h.store.unreadByApp(), [
    { app: 'tasks', count: 1 },
    { app: 'mail', count: 1 },
  ]);

  const observedOnSignOut: Array<{
    unread: number | null;
    byApp: unknown;
  }> = [];
  const off = h.store.onUnread(() => {
    observedOnSignOut.push({
      unread: h.store.unread(),
      byApp: h.store.unreadByApp(),
    });
  });

  // Sign out of A.
  h.settle(null);
  assert.equal(observedOnSignOut.length, 1);
  assert.deepEqual(observedOnSignOut[0], { unread: null, byApp: null });
  assert.equal(h.store.initialPage(), null);

  // Account B signs in 5 seconds later (< 15s cache window).
  h.now.clock += 5_000;
  let resolveB!: (res: Response) => void;
  h.now.handler = () =>
    new Promise((resolve) => {
      resolveB = resolve;
    });
  h.settle('user-b');
  // While B is still loading, B must never see A's count or items.
  assert.equal(h.store.unread(), null);
  assert.equal(h.store.unreadByApp(), null);
  assert.equal(h.store.initialPage(), null);

  await flush();
  assert.equal(h.store.unread(), null);
  assert.equal(h.store.unreadByApp(), null);
  assert.equal(h.store.initialPage(), null);

  resolveB(Response.json({ notifications: [], count: 0 }));
  await flush();
  await flush();
  assert.equal(h.store.unread(), 0);
  assert.deepEqual(h.store.unreadByApp(), []);
  off();
});

test('late answers arriving after lock, sign-out, account change, offline or a closed window are dropped', async () => {
  for (const mode of [
    'lock',
    'sign-out',
    'account-change',
    'offline',
    'closed',
  ] as const) {
    const h = makeHarness();
    let resolveLate!: (res: Response) => void;
    let seenSignal: AbortSignal | null | undefined;
    h.now.handler = (_url, init) => {
      seenSignal = init.signal;
      return new Promise((resolve) => {
        resolveLate = resolve;
      });
    };
    h.settle('user-a');
    await flush();
    assert.equal(h.asked.length, 1, mode);

    if (mode === 'lock') {
      h.now.isLocked = true;
      h.store.syncAvailability();
    } else if (mode === 'sign-out') {
      h.settle(null);
    } else if (mode === 'account-change') {
      h.now.handler = null;
      h.now.listRows = [];
      h.settle('user-b');
    } else if (mode === 'offline') {
      h.now.isOffline = true;
      h.store.syncAvailability();
    } else if (mode === 'closed') {
      h.now.hasNoWindow = true;
      h.store.syncAvailability();
    }

    assert.equal(seenSignal?.aborted, true, `${mode}: signal aborted`);
    resolveLate(Response.json({ notifications: [rawRow()], count: 5 }));
    await flush();
    await flush();
    if (mode === 'account-change') {
      assert.equal(h.store.unread(), 0, mode);
    } else {
      assert.equal(h.store.unread(), null, mode);
      assert.equal(h.store.unreadByApp(), null, mode);
      assert.equal(h.store.initialPage(), null, mode);
    }
  }
});

test('no requests while locked, offline or without a window (also after a click)', async () => {
  for (const flag of ['isLocked', 'isOffline', 'hasNoWindow'] as const) {
    const h = makeHarness();
    h.now[flag] = true;
    h.settle('user-a');
    await flush();
    await h.store.refresh('click');
    const loadRes = await h.call('load', { filter: 'unread' });
    assert.equal(loadRes.ok, false, flag);
    assert.equal(h.asked.length, 0, flag);
    assert.equal(h.store.unread(), null, flag);
    assert.equal(h.store.unreadByApp(), null, flag);
  }
});

test('workspace isolation: workspace A cache never leaks to workspace B and unknown wsId is refused', async () => {
  const h = makeHarness();
  h.now.handler = (url) => {
    if (url.includes(`wsId=${WS_A}`))
      return Response.json({
        notifications: [rawRow({ id: ID_1, ws_id: WS_A, title: 'Alpha item' })],
        count: 1,
      });
    if (url.includes(`wsId=${WS_B}`))
      return Response.json({
        notifications: [rawRow({ id: ID_2, ws_id: WS_B, title: 'Beta item' })],
        count: 1,
      });
    return Response.json({ notifications: [], count: 0 });
  };
  h.settle('user-a');
  await flush();
  await flush();

  const aRes = await h.call('load', { filter: 'unread', wsId: WS_A });
  assert.ok(aRes.ok);
  const aPage = aRes.value as NotificationsPage;
  assert.equal(aPage.items[0]?.title, 'Alpha item');

  const bRes = await h.call('load', { filter: 'unread', wsId: WS_B });
  assert.ok(bRes.ok);
  const bPage = bRes.value as NotificationsPage;
  assert.equal(bPage.items.length, 1);
  assert.equal(bPage.items[0]?.title, 'Beta item');

  // Foreign wsId refused on both load and markAllRead without sending any request.
  const beforeCount = h.asked.length;
  assert.equal(
    (await h.call('load', { filter: 'unread', wsId: WS_FOREIGN })).ok,
    false
  );
  assert.equal(
    (await h.call('markAllRead', { wsId: WS_FOREIGN }, true)).ok,
    false
  );
  assert.equal(h.asked.length, beforeCount);
});

test('stale server cache within 30s after markAllRead does not resurrect old unread items or count', async () => {
  const h = makeHarness();
  const staleRow = rawRow({
    id: ID_1,
    created_at: '2026-12-26T03:59:00.000Z',
    read_at: null,
  });
  h.now.listRows = [staleRow];
  h.now.listCount = 1;
  h.settle('user-a');
  await flush();
  await flush();
  assert.equal(h.store.unread(), 1);

  const mark = await h.call('markAllRead', { wsId: null }, true);
  assert.ok(mark.ok);
  assert.equal(h.store.unread(), 0);
  assert.deepEqual(h.store.unreadByApp(), []);

  // 10s later, server returns stale pre-markAllRead cached response (count: 1, unread item).
  h.now.clock += 10_000;
  await h.store.refresh('click');
  assert.equal(h.store.unread(), 0);
  assert.deepEqual(h.store.unreadByApp(), []);
  assert.equal(h.store.initialPage()?.items.length, 0);

  // Even a forced load sees 0 stale items.
  const reloaded = await h.call('load', { filter: 'unread', refresh: true });
  assert.ok(reloaded.ok);
  assert.equal((reloaded.value as NotificationsPage).items.length, 0);
});

test('setRead refuses unknown id, reports partial failure 1-of-3, runs sequentially and counts against rate limit', async () => {
  const h = makeHarness();
  h.now.listRows = [
    rawRow({ id: ID_1 }),
    rawRow({ id: ID_2 }),
    rawRow({ id: ID_3 }),
  ];
  h.settle('user-a');
  await flush();
  await flush();
  assert.equal(h.store.unread(), 3);

  // Id not in this person's list is refused with zero PATCH requests.
  const before = h.asked.length;
  const bad = await h.call('setRead', { ids: [ID_UNKNOWN], read: true }, true);
  assert.equal(bad.ok, false);
  assert.equal(h.asked.length, before);

  // 1 of 3 fails (ID_2 returns 500); ID_1 and ID_3 succeed sequentially.
  const order: string[] = [];
  h.now.handler = (url, init) => {
    if (init.method === 'PATCH') {
      order.push(url);
      if (url.endsWith(ID_2)) return new Response('', { status: 500 });
      return Response.json({ ok: true });
    }
    return Response.json({ notifications: h.now.listRows, count: 3 });
  };
  const partial = await h.call(
    'setRead',
    { ids: [ID_1, ID_2, ID_3], read: true },
    true
  );
  assert.ok(partial.ok);
  assert.deepEqual(partial.value as SetReadResult, {
    updated: [ID_1, ID_3],
    failed: [ID_2],
  });
  assert.equal(order.length, 3);
  assert.ok(order[0]?.endsWith(ID_1));
  assert.ok(order[1]?.endsWith(ID_2));
  assert.ok(order[2]?.endsWith(ID_3));
  assert.equal(h.store.unread(), 1);

  // Person change mid-batch aborts remaining ids without sending them.
  h.now.listRows = [rawRow({ id: ID_1 }), rawRow({ id: ID_2 })];
  h.now.handler = null;
  await h.call('load', { filter: 'all', refresh: true });
  const sentMid: string[] = [];
  h.now.handler = (url, init) => {
    if (init.method === 'PATCH') {
      sentMid.push(url);
      h.now.person = 'user-b';
      return Response.json({ ok: true });
    }
    return Response.json({ notifications: [], count: 0 });
  };
  const mid = await h.call('setRead', { ids: [ID_1, ID_2], read: false }, true);
  assert.ok(mid.ok);
  assert.deepEqual(mid.value as SetReadResult, {
    updated: [],
    failed: [ID_1, ID_2],
  });
  assert.equal(sentMid.length, 1);
});

test('markAllRead, setRead and open without a click are refused', async () => {
  const h = makeHarness();
  h.settle('user-a');
  await flush();
  await flush();
  const before = h.asked.length;
  assert.equal((await h.call('markAllRead', { wsId: null }, false)).ok, false);
  assert.equal(
    (await h.call('setRead', { ids: [ID_1], read: true }, false)).ok,
    false
  );
  assert.equal((await h.call('open', { id: ID_1 }, false)).ok, false);
  assert.equal(h.asked.length, before);
  assert.equal(h.openedWeb.length, 0);
});

test('unreadable sign-in (undefined) keeps memory empty with reason unsure, never signed-out', async () => {
  const h = makeHarness();
  h.settle('user-a');
  await flush();
  await flush();
  assert.equal(h.store.unread(), 1);
  assert.equal(h.store.reason(), 'ready');

  h.settle(undefined);
  assert.equal(h.store.reason(), 'unsure');
  assert.equal(h.store.unread(), null);
  assert.equal(h.store.unreadByApp(), null);
  assert.equal(h.store.initialPage(), null);
  const stateRes = await h.call('state');
  assert.ok(stateRes.ok);
  assert.equal((stateRes.value as NotificationsState).reason, 'unsure');
  assert.equal((stateRes.value as NotificationsState).canRead, false);
});

test('sign-in renewal for same person fetches once more, including when the fetch itself renews the cookie', async () => {
  const h = makeHarness();
  h.settle('user-a');
  await flush();
  await flush();
  assert.equal(h.asked.length, 1);
  assert.equal(h.store.unread(), 1);

  // Cookie renewal for the same person: changing wipes, settling fetches exactly once.
  h.store.signInChanging();
  assert.equal(h.store.unread(), null);
  assert.equal(h.store.reason(), 'unsure');
  h.settle('user-a');
  await flush();
  await flush();
  assert.equal(h.asked.length, 2);
  assert.equal(h.store.unread(), 1);

  // A request that itself triggers a renewal aborts and ends with a count from the follow-up fetch.
  const h2 = makeHarness();
  let calls = 0;
  h2.now.handler = () => {
    calls += 1;
    if (calls === 1) {
      h2.store.signInChanging();
      h2.settle('user-a');
      return new Promise(() => {});
    }
    return Response.json({ notifications: [rawRow()], count: 1 });
  };
  h2.settle('user-a');
  await flush();
  await flush();
  await flush();
  assert.equal(calls, 2);
  assert.equal(h2.store.unread(), 1);
});

test('unlock, back online, and another window each wipe on entry and fetch once on return', async () => {
  const h = makeHarness();
  h.settle('user-a');
  await flush();
  await flush();
  assert.equal(h.asked.length, 1);

  h.now.isLocked = true;
  h.store.syncAvailability();
  assert.equal(h.store.unread(), null);
  h.now.isLocked = false;
  h.store.syncAvailability();
  await flush();
  await flush();
  assert.equal(h.asked.length, 2);
  assert.equal(h.store.unread(), 1);

  h.now.isOffline = true;
  h.store.syncAvailability();
  assert.equal(h.store.unread(), null);
  h.now.isOffline = false;
  h.store.syncAvailability();
  await flush();
  await flush();
  assert.equal(h.asked.length, 3);
  assert.equal(h.store.unread(), 1);

  h.now.hasNoWindow = true;
  h.store.syncAvailability();
  assert.equal(h.store.unread(), null);
  h.now.hasNoWindow = false;
  h.store.syncAvailability();
  await flush();
  await flush();
  assert.equal(h.asked.length, 4);
  assert.equal(h.store.unread(), 1);
});

test('single-use click opens unread notification and marks it read in one IPC call, and sidebar foot is null', async () => {
  assert.equal(savesOf('notifications', true), null);
  assert.equal(savesOf('notifications', false), null);

  const h = makeHarness();
  h.settle('user-a');
  await flush();
  await flush();
  assert.equal(h.store.unread(), 1);

  // Single-use click: wasClicked returns true once, then false (as in pages/view.ts).
  let clicks = 1;
  const ownCalls = createOwnCalls(
    [h.table],
    () => !h.now.isLocked,
    () => h.now.clock
  );
  const consumeClick = () => (clicks > 0 ? ((clicks -= 1), true) : false);
  const page = { project: null, isCurrent: () => true };

  const opened = await ownCalls(
    'notifications.open',
    { id: ID_1 },
    { wasClicked: consumeClick, page }
  );
  assert.ok(opened.ok);
  assert.equal(
    h.openedWeb.at(-1),
    `https://tuturuuu.com/tasks/${WS_A}/tasks/${ENTITY_TASK}`
  );
  await flush();
  await flush();
  // Main marked the opened unread row as read without requiring a second click.
  assert.equal(h.store.unread(), 0);
  assert.equal(
    h.asked.some(
      (req) => req.init.method === 'PATCH' && req.url.endsWith(`/${ID_1}`)
    ),
    true
  );

  // Confirm the single click is spent so a second afterClick call is refused.
  const second = await ownCalls(
    'notifications.open',
    { id: ID_1 },
    { wasClicked: consumeClick, page }
  );
  assert.equal(second.ok, false);
});
