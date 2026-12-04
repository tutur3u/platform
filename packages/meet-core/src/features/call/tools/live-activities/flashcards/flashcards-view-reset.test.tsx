// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { expect, it } from 'vitest';
import { useFlashcardView } from './flashcards-view';

type Input = Parameters<typeof useFlashcardView>[0];

it('keeps a self-study reader in place on a save of the same deck and resets on another deck', () => {
  const room: Input['room'] = {
    cards: [
      { id: '00000000-0000-4000-8000-000000000001', front: 'A', back: 'a' },
      { id: '00000000-0000-4000-8000-000000000002', front: 'B', back: 'b' },
    ],
    index: 0,
    flipped: false,
    study: true,
    deck: '00000000-0000-4000-8000-0000000000d1',
  };
  const { result, rerender } = renderHook(
    (input: Input) => useFlashcardView(input),
    { initialProps: { room, canManage: false } }
  );
  act(() => result.current.go(1));
  expect(result.current.position).toBe(1);

  // The editor saves the same deck: the room issues new card ids.
  rerender({
    room: {
      ...room,
      cards: [
        { id: '00000000-0000-4000-8000-000000000003', front: 'A', back: 'a' },
        { id: '00000000-0000-4000-8000-000000000004', front: 'B2', back: 'b' },
      ],
    },
    canManage: false,
  });
  expect(result.current.position).toBe(1);
  expect(result.current.card?.front).toBe('B2');

  // The host switches decks: the reader returns to the host's card.
  rerender({
    room: {
      ...room,
      deck: '00000000-0000-4000-8000-0000000000d2',
      cards: [
        { id: '00000000-0000-4000-8000-000000000005', front: 'X', back: 'x' },
        { id: '00000000-0000-4000-8000-000000000006', front: 'Y', back: 'y' },
      ],
    },
    canManage: false,
  });
  expect(result.current.position).toBe(0);
  expect(result.current.following).toBe(true);
});
