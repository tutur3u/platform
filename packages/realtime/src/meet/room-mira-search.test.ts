import { beforeEach, expect, it } from 'vitest';
import { admitOrHold, createMeetRoomSnapshot } from './index';
import {
  applyMiraRoomConsent,
  fenceMiraRoomRequest,
} from './room-mira-consent';
import {
  acceptMira,
  miraChoice,
  miraToken as token,
  withConfirm,
} from './room-mira.fixtures';
import { admitMiraSearch, MIRA_SEARCH_LIMITS } from './room-mira-search';
import {
  type RoomChatMessage,
  roomService,
  type RoomServiceState,
} from './room-service';

const host = '00000000-0000-4000-8000-0000000000a1';
const bob = '00000000-0000-4000-8000-0000000000b2';
let room: RoomServiceState;

function act(id: string, input: unknown) {
  const t = token(id, 'speaker');
  const run = (current: RoomServiceState, command: unknown) =>
    applyMiraRoomConsent(current, t, command) ??
    fenceMiraRoomRequest(current, t, command, () =>
      roomService(current, t, command)
    );
  const result = withConfirm(run(room, input), run);
  room = result.state;
  return result;
}
const message = (id: string, accountId: string, body: string) =>
  ({
    type: 'chat.message',
    id,
    body,
    userId: accountId,
    accountId,
    displayName: accountId,
    createdAt: '2026-11-24T00:00:00Z',
  }) as RoomChatMessage;
const reserve = (id: string, messageId: string, search = true) =>
  act(id, { action: 'ai.reserve', messageId, ...(search ? { search } : {}) });
const searchOf = (result: { body: unknown }) =>
  (result.body as { search?: unknown }).search;

beforeEach(() => {
  room = createMeetRoomSnapshot();
  for (const id of [host, bob])
    room = admitOrHold(
      room,
      token(id, 'speaker'),
      '2026-11-24T00:00:00Z'
    ).state;
  room = acceptMira(room, host);
  for (const id of [host, bob]) act(id, miraChoice(room, 'on'));
  room = {
    ...room,
    chat: Array.from(
      { length: MIRA_SEARCH_LIMITS.perAccount * 2 + 2 },
      (_, index) =>
        message(
          `ask-${index}`,
          index % 2 ? bob : host,
          `@mira question ${index}`
        )
    ),
  };
});

const finish = (id: string, messageId: string) =>
  act(id, { action: 'ai.finish', messageId, costUsd: 0 });

it('admits a search only on the requester’s own mention and records it', () => {
  // Bob cannot search on the host's question: the mention is not his.
  expect(reserve(bob, 'ask-0').status).toBe(404);
  expect(room.miraSearch).toBeUndefined();
  const own = reserve(host, 'ask-0');
  expect(own.status ?? 200).toBe(200);
  expect(searchOf(own)).toBe(true);
  expect(room.miraSearch?.searches).toEqual([
    { accountId: host, at: expect.any(Number) },
  ]);
});

it('records no search for an ask without the explicit choice', () => {
  const plain = reserve(host, 'ask-0', false);
  expect(searchOf(plain)).toBeUndefined();
  expect(room.miraSearch).toBeUndefined();
});

it('answers without search once an account reaches its budget', () => {
  for (let index = 0; index < MIRA_SEARCH_LIMITS.perAccount; index++) {
    const id = `ask-${index * 2}`;
    expect(searchOf(reserve(host, id))).toBe(true);
    finish(host, id);
  }
  const over = reserve(host, `ask-${MIRA_SEARCH_LIMITS.perAccount * 2}`);
  expect(over.status ?? 200).toBe(200);
  expect(searchOf(over)).toBe('rate_limited');
  expect(room.miraSearch?.searches).toHaveLength(MIRA_SEARCH_LIMITS.perAccount);
  // Another account still has its own budget.
  expect(searchOf(reserve(bob, 'ask-1'))).toBe(true);
});

it('limits the room as a whole and frees searches after the window', () => {
  const now = Date.UTC(2026, 11, 3);
  let state: {
    miraSearch?: { searches: { accountId: string; at: number }[] };
  } = {};
  for (let index = 0; index < MIRA_SEARCH_LIMITS.perRoom; index++) {
    const admitted = admitMiraSearch(state, `account-${index}`, now);
    expect(admitted.ok).toBe(true);
    if (admitted.ok) state = { miraSearch: admitted.state };
  }
  expect(admitMiraSearch(state, 'another', now).ok).toBe(false);
  expect(
    admitMiraSearch(state, 'another', now + MIRA_SEARCH_LIMITS.windowMs).ok
  ).toBe(true);
});

it('never counts a future-dated or invalid entry toward the budget', () => {
  const now = Date.UTC(2026, 11, 3);
  const admitted = admitMiraSearch(
    {
      miraSearch: {
        searches: [
          { accountId: 'a', at: Number.NaN },
          { accountId: 'a', at: now + 60_000 },
        ],
      },
    },
    'a',
    now
  );
  expect(admitted).toEqual({
    ok: true,
    state: { searches: [{ accountId: 'a', at: now }] },
  });
});

it('gives the search guard every message the room shows, never the model', () => {
  const carol = '00000000-0000-4000-8000-0000000000c3'; // never turned Mira on
  room = {
    ...room,
    chat: [
      message('older-41', bob, 'the shipment leaves the north dock friday'),
      message('opted-out', carol, 'my salary review is on the third floor'),
      ...Array.from({ length: 60 }, (_, index) =>
        message(
          `ask-${index}`,
          index % 2 ? bob : host,
          `@mira question ${index}`
        )
      ),
    ],
  };
  const admitted = reserve(host, 'ask-58');
  const body = admitted.body as {
    chat: RoomChatMessage[];
    searchChat: string[];
  };
  expect(body.searchChat).toContain(
    'the shipment leaves the north dock friday'
  );
  expect(body.searchChat).toContain('my salary review is on the third floor');
  expect(body.searchChat).not.toContain('@mira question 58');
  expect(body.searchChat).toHaveLength(61);
  // The model's chat stays the consented recent window.
  expect(body.chat.map((item) => item.id)).not.toContain('older-41');
  expect(body.chat.map((item) => item.id)).not.toContain('opted-out');
  expect(
    (reserve(host, 'ask-56', false).body as { searchChat?: unknown }).searchChat
  ).toBeUndefined();
});
