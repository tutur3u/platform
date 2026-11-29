import { describe, expect, it } from 'vitest';
import { flashcardView } from './flashcards-view';

const deck = [
  { id: 'a', front: 'A front', back: 'A back' },
  { id: 'b', front: 'B front', back: 'B back' },
];
const fronts = deck.map(({ id, front }) => ({ id, front }));
const base = { own: null, face: null };

describe('flashcardView', () => {
  it('gives managers every back and a private turn of the room card', () => {
    const room = { cards: fronts, index: 1, flipped: false, study: false };
    const view = flashcardView({ ...base, room, deck, canManage: true });
    expect(view).toMatchObject({
      card: { id: 'b', back: 'B back' },
      canFlip: true,
      canBrowse: false,
      showBack: false,
    });
    expect(
      flashcardView({
        room,
        deck,
        canManage: true,
        own: 0,
        face: { id: 'b', back: true },
      })
    ).toMatchObject({ position: 1, showBack: true });
  });

  it('keeps attendees on the side the host reveals without self-study', () => {
    const hidden = { cards: fronts, index: 0, flipped: false };
    expect(
      flashcardView({
        ...base,
        room: hidden,
        canManage: false,
        face: { id: 'a', back: true },
        own: 1,
      })
    ).toMatchObject({
      position: 0,
      canFlip: false,
      canBrowse: false,
      showBack: false,
    });
    const revealed = {
      cards: [deck[0]!, fronts[1]!],
      index: 0,
      flipped: true,
      study: false,
    };
    expect(
      flashcardView({ ...base, room: revealed, canManage: false })
    ).toMatchObject({ showBack: true, canFlip: false });
  });

  it('lets attendees turn and browse during self-study', () => {
    const room = { cards: deck, index: 0, flipped: true, study: true };
    const own = flashcardView({
      room,
      canManage: false,
      own: 1,
      face: null,
    });
    // Off the host's card, it starts on its front.
    expect(own).toMatchObject({
      position: 1,
      following: false,
      canFlip: true,
      canBrowse: true,
      showBack: false,
    });
    // A deck that shrank keeps the place inside it.
    expect(
      flashcardView({
        room: { ...room, cards: [deck[0]!] },
        canManage: false,
        own: 5,
        face: null,
      }).position
    ).toBe(0);
  });
});
