import { expect, it } from 'vitest';
import { INITIAL_CALL_STATE, reduceCallState } from './call-state';

const at = '2026-12-03T08:00:00.000Z';

it('keeps one custom emoji a room broadcasts and drops anything else', () => {
  let state = reduceCallState(INITIAL_CALL_STATE, {
    type: 'reaction.emoji',
    emoji: '\u{1F984}',
    userId: 'u1',
    createdAt: at,
  });
  expect(state.reactions).toEqual([
    { emoji: '\u{1F984}', userId: 'u1', createdAt: at },
  ]);
  for (const emoji of ['hello', '<b>x</b>', '\u{1F984}\u{1F984}', ''])
    state = reduceCallState(state, {
      type: 'reaction.emoji',
      emoji,
      userId: 'u2',
      createdAt: at,
    });
  expect(state.reactions).toHaveLength(1);
});

it('keeps only the known fields of a built-in reaction', () => {
  const state = reduceCallState(INITIAL_CALL_STATE, {
    type: 'reaction',
    reaction: 'clap',
    userId: 'u1',
    createdAt: at,
  });
  expect(state.reactions).toEqual([
    { reaction: 'clap', userId: 'u1', createdAt: at },
  ]);
});
