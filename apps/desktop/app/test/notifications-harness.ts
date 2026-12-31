import type { Identity } from '../src/main/identity.ts';
import { NotificationsStore } from '../src/main/notifications/store.ts';
import { notificationsTable } from '../src/main/notifications/table.ts';
import { createOwnCalls } from '../src/main/pages/own-calls.ts';
import type { NotificationWorkspace } from '../src/shared/notifications/calls.ts';

export const WS_A = '11111111-1111-4111-8111-111111111111';
export const WS_B = '22222222-2222-4222-8222-222222222222';
export const WS_FOREIGN = '99999999-9999-4999-8999-999999999999';
export const ID_1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
export const ID_2 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2';
export const ID_3 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3';
export const ID_UNKNOWN = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa9';
export const ENTITY_TASK = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1';
export const MAILBOX_ID = 'cccccccc-cccc-4ccc-8ccc-ccccccccccc1';
export const THREAD_ID = 'dddddddd-dddd-4ddd-8ddd-ddddddddddd1';
export const CONV_ID = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee1';
export const TRACK_ID = 'ffffffff-ffff-4fff-8fff-fffffffffff1';

const WORKSPACES: readonly NotificationWorkspace[] = [
  { id: WS_A, name: 'Personal', personal: true },
  { id: WS_B, name: 'Studio', personal: false },
];

export type Asked = { url: string; init: RequestInit };

export function rawRow(overrides: Record<string, unknown> = {}) {
  return {
    id: ID_1,
    ws_id: WS_A,
    type: 'task_assigned',
    title: 'Sample task assigned',
    description: 'Review draft notes',
    data: { task_name: 'Draft notes', url: 'https://evil.example/phish' },
    entity_type: 'task',
    entity_id: ENTITY_TASK,
    read_at: null,
    created_at: '2026-12-26T03:00:00.000Z',
    actor: {
      display_name: 'Example Person',
      email: 'private@example.test',
    },
    ...overrides,
  };
}

export function makeHarness() {
  const asked: Asked[] = [];
  /** What a look that no page has asked for has brought. */
  const looks: (number | null)[] = [];
  const openedWeb: string[] = [];
  let openedSettings = 0;
  const now = {
    person: 'user-a' as string | null | undefined,
    isLocked: false,
    isOffline: false,
    hasNoWindow: false,
    isWatched: true,
    clock: Date.parse('2026-12-26T04:00:00.000Z'),
    workspaces: WORKSPACES as readonly NotificationWorkspace[],
    activeWsId: WS_A as string | null,
    handler: null as
      | ((url: string, init: RequestInit) => Response | Promise<Response>)
      | null,
    listRows: [rawRow()] as unknown[],
    listCount: null as number | null,
  };

  const store = new NotificationsStore({
    webFor: () => ({
      async fetch(url, init = {}) {
        const href = String(url);
        asked.push({ url: href, init });
        if (now.handler) return now.handler(href, init);
        if (init.method === 'PATCH') return Response.json({ ok: true });
        return Response.json({
          notifications: now.listRows,
          count: now.listCount ?? now.listRows.length,
        });
      },
    }),
    person: async (): Promise<Identity | null | undefined> =>
      now.person
        ? { person: now.person, session: 'sess-1' }
        : (now.person as null | undefined),
    isLocked: () => now.isLocked,
    isOffline: () => now.isOffline,
    hasWindow: () => !now.hasNoWindow,
    isWatched: () => now.isWatched,
    signIn: () => ({ endsSoon: async () => false, isThere: async () => true }),
    looked: () => void looks.push(store.unread()),
    workspaces: () => now.workspaces,
    clock: () => now.clock,
  });

  const table = notificationsTable({
    store,
    workspaces: () => now.workspaces,
    activeWorkspaceId: () => now.activeWsId,
    openWeb: (url) => openedWeb.push(url),
    openSettings: () => {
      openedSettings += 1;
    },
  });

  const ownCalls = createOwnCalls(
    [table],
    () => !now.isLocked,
    () => now.clock
  );

  const settle = (person: string | null | undefined) => {
    now.person = person;
    store.signInSettled(
      person ? { person, session: 'sess-1' } : (person as null | undefined)
    );
  };

  const call = (
    name: string,
    value: unknown = {},
    clicked = true,
    isCurrent = true
  ) =>
    ownCalls(`notifications.${name}`, value, {
      wasClicked: () => clicked,
      page: { project: null, isCurrent: () => isCurrent },
    });

  return {
    asked,
    call,
    looks,
    now,
    openedSettings: () => openedSettings,
    openedWeb,
    settle,
    store,
    table,
  };
}

export const flush = () => new Promise((resolve) => setImmediate(resolve));
