import { describe, expect, it } from 'vitest';
import { action, host, room } from './live-activities.fixtures';

/** Saving flashcards for the deck on show versus switching decks. */
describe('flashcards deck saves', () => {
  it('keeps self-study open on a save of the same deck and closes it on another deck', () => {
    const cards = [{ front: 'Cell', back: 'Unit of life' }];
    const deckA = '00000000-0000-4000-8000-0000000000a1';
    const deckB = '00000000-0000-4000-8000-0000000000b2';
    const set = action(room(), host, {
      kind: 'flashcards.set',
      cards,
      deck: deckA,
    });
    const open = action(set.state, host, {
      kind: 'flashcards.study',
      open: true,
    });
    expect(open.broadcast).toMatchObject([
      { snapshot: { flashcards: { deck: deckA, study: true } } },
    ]);
    // The editor saves the deck on show: readers stay in self-study.
    const saved = action(open.state, host, {
      kind: 'flashcards.set',
      cards: [...cards, { front: 'Atom', back: 'Unit of matter' }],
      deck: deckA,
    });
    expect(saved.broadcast).toMatchObject([
      { snapshot: { flashcards: { deck: deckA, study: true } } },
    ]);
    // Switching to another deck starts the room over.
    const switched = action(saved.state, host, {
      kind: 'flashcards.set',
      cards,
      deck: deckB,
    });
    expect(switched.broadcast).toMatchObject([
      { snapshot: { flashcards: { deck: deckB, study: false } } },
    ]);
    // A save that names no deck also starts over and clears the deck.
    const unnamed = action(open.state, host, { kind: 'flashcards.set', cards });
    const snapshot = (
      unnamed.broadcast[0] as { snapshot: { flashcards: object } }
    ).snapshot.flashcards;
    expect(snapshot).toMatchObject({ study: false });
    expect(snapshot).not.toHaveProperty('deck');
  });

  it('keeps unchanged card ids, the host card and known marks on a same-deck save', () => {
    const deck = '00000000-0000-4000-8000-0000000000a1';
    const set = action(room(), host, {
      kind: 'flashcards.set',
      cards: [
        { front: 'Cell', back: 'Unit of life' },
        { front: 'Atom', back: 'Unit of matter' },
        { front: 'Gene', back: 'Unit of heredity' },
      ],
      deck,
    });
    const [cell, atom, gene] = set.state.liveActivities!.flashcards.cards;
    const shown = action(set.state, host, {
      kind: 'flashcards.show',
      index: 1,
      cardId: atom!.id,
      flipped: true,
    });
    const marked = action(shown.state, host, {
      kind: 'flashcards.mark',
      cardId: gene!.id,
      known: true,
    });
    const markedBoth = action(marked.state, host, {
      kind: 'flashcards.mark',
      cardId: cell!.id,
      known: true,
    });
    // The editor drops Cell, edits Gene and moves Atom to the end.
    const saved = action(markedBoth.state, host, {
      kind: 'flashcards.set',
      cards: [
        { front: 'Gene', back: 'Unit of inheritance' },
        { front: 'Atom', back: 'Unit of matter' },
      ],
      deck,
    });
    const after = saved.state.liveActivities!.flashcards;
    expect(after.cards[1]!.id).toBe(atom!.id);
    expect(after.cards[0]!.id).not.toBe(gene!.id);
    expect(after.index).toBe(1);
    expect(after.flipped).toBe(true);
    expect(after.progress).toEqual({});
    // A save that keeps a marked card keeps the mark.
    const kept = action(markedBoth.state, host, {
      kind: 'flashcards.set',
      cards: [{ front: 'Cell', back: 'Unit of life' }],
      deck,
    });
    const keptState = kept.state.liveActivities!.flashcards;
    expect(keptState.cards[0]!.id).toBe(cell!.id);
    expect(Object.values(keptState.progress)).toEqual([[cell!.id]]);
    expect(keptState.index).toBe(0);
    expect(keptState.flipped).toBe(false);
  });
});
