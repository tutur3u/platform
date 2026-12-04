import { expect, it } from 'vitest';
import { INITIAL_CALL_STATE, reduceCallState } from './call-state';

const message = (id: string, createdAt: string, body = id) => ({
  type: 'chat.message' as const,
  id,
  userId: 'other',
  displayName: 'Dan Dinh',
  body,
  createdAt,
});
const admitted = {
  ...INITIAL_CALL_STATE,
  admission: 'admitted' as const,
  selfUserId: 'self',
};

it('a live clear empties the room chat on this device', () => {
  let state = reduceCallState(admitted, message('a', '2026-12-04T10:01:00Z'));
  state = reduceCallState(state, message('b', '2026-12-04T10:02:00Z'));
  state = reduceCallState(state, {
    type: 'chat.cleared',
    clearedAt: '2026-12-04T10:05:00Z',
    by: 'Dan Dinh',
  });
  expect(state.chat).toEqual([]);
  state = reduceCallState(state, {
    ...message('line', '2026-12-04T10:05:00Z', 'Chat was cleared by Dan Dinh'),
    system: { kind: 'chat.cleared', by: 'Dan Dinh' },
  });
  expect(state.chat.map(({ id, system }) => [id, system?.kind])).toEqual([
    ['line', 'chat.cleared'],
  ]);
});

it('a replayed clear line after a reconnect drops what this device kept from before', () => {
  let state = reduceCallState(admitted, message('a', '2026-12-04T10:01:00Z'));
  state = reduceCallState(state, {
    ...message('line', '2026-12-04T10:05:00Z'),
    system: { kind: 'chat.cleared', by: 'Dan Dinh' },
    replayed: true,
  });
  state = reduceCallState(state, {
    ...message('after', '2026-12-04T10:06:00Z'),
    replayed: true,
  });
  expect(state.chat.map(({ id }) => id)).toEqual(['line', 'after']);
});
