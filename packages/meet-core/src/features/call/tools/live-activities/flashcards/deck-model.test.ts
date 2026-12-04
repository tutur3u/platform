import { describe, expect, it } from 'vitest';
import {
  archivedDecks,
  deckCards,
  deckProgress,
  deckReorderWrites,
  moveItem,
  orderedDecks,
  parseBulkCards,
  progressSummary,
  shuffleItems,
} from './deck-model';

const deck = (id: string, metadata: Record<string, unknown> = {}) => ({
  id,
  metadata,
});

describe('deck order and archive', () => {
  it('orders positioned decks first and leaves archived decks out', () => {
    const decks = [
      deck('a'),
      deck('b', { position: 1 }),
      deck('c', { archived: true, position: 0 }),
      deck('d', { position: 0 }),
      deck('e'),
    ];
    expect(orderedDecks(decks).map(({ id }) => id)).toEqual([
      'd',
      'b',
      'a',
      'e',
    ]);
    expect(archivedDecks(decks).map(({ id }) => id)).toEqual(['c']);
  });

  it('writes positions for every moved deck and keeps their other settings', () => {
    const decks = [
      deck('a', { cards: [{ front: 'x', back: 'y' }] }),
      deck('b'),
      deck('c'),
    ];
    expect(deckReorderWrites(decks, 'c', -1)).toEqual([
      {
        id: 'a',
        metadata: { cards: [{ front: 'x', back: 'y' }], position: 0 },
      },
      { id: 'c', metadata: { position: 1 } },
      { id: 'b', metadata: { position: 2 } },
    ]);
    // Already positioned decks that do not move are not written again.
    const placed = [
      deck('a', { position: 0 }),
      deck('b', { position: 1 }),
      deck('c', { position: 2 }),
    ];
    expect(deckReorderWrites(placed, 'b', 1)).toEqual([
      { id: 'c', metadata: { position: 1 } },
      { id: 'b', metadata: { position: 2 } },
    ]);
    // Moving past either end changes nothing.
    expect(deckReorderWrites(placed, 'a', -1)).toEqual([]);
    expect(deckReorderWrites(placed, 'missing', 1)).toEqual([]);
  });

  it('moves and shuffles items without losing any', () => {
    expect(moveItem(['a', 'b', 'c'], 0, 2)).toEqual(['b', 'c', 'a']);
    expect(moveItem(['a', 'b', 'c'], 2, -5)).toEqual(['c', 'a', 'b']);
    expect(moveItem(['a', 'b'], 4, 0)).toEqual(['a', 'b']);
    const shuffled = shuffleItems(['a', 'b', 'c', 'd'], () => 0);
    expect(shuffled).toEqual(['b', 'c', 'd', 'a']);
    expect([...shuffled].sort()).toEqual(['a', 'b', 'c', 'd']);
  });
});

describe('parseBulkCards', () => {
  it('reads one front | back card per line', () => {
    expect(
      parseBulkCards(
        'Heart | Pumps blood\r\n\n  Lungs|Exchange gases  \nPi | 3 | roughly'
      )
    ).toEqual({
      cards: [
        { front: 'Heart', back: 'Pumps blood' },
        { front: 'Lungs', back: 'Exchange gases' },
        { front: 'Pi', back: '3 | roughly' },
      ],
      invalidLines: [],
    });
  });

  it('names lines that are not a full card instead of guessing', () => {
    const long = 'x'.repeat(201);
    expect(
      parseBulkCards(
        `No separator\n | only back\nfront |\n${long} | b\nok | yes`
      )
    ).toEqual({
      cards: [{ front: 'ok', back: 'yes' }],
      invalidLines: [1, 2, 3, 4],
    });
    expect(parseBulkCards('')).toEqual({ cards: [], invalidLines: [] });
  });
});

describe('per-deck progress', () => {
  it('reads saved cards and progress defensively', () => {
    expect(
      deckCards({ cards: [{ front: 'a', back: 'b' }, { front: 1 }, null] })
    ).toEqual([{ front: 'a', back: 'b' }]);
    expect(deckProgress({})).toBeNull();
    expect(
      deckProgress({ progress: { participants: 'x', total: 1 } })
    ).toBeNull();
  });

  it('summarises who studied a deck and how much they know', () => {
    const progress = {
      participants: [
        { participantId: 'p1', known: 4 },
        { participantId: 'p2', known: 2 },
        { participantId: 'p3', known: 0 },
      ],
      total: 4,
      savedAt: '2026-12-04T00:00:00.000Z',
    };
    expect(progressSummary(progress)).toEqual({
      participants: 3,
      mastered: 1,
      percent: 50,
    });
    expect(progressSummary({ ...progress, participants: [] })).toBeNull();
    expect(progressSummary(null)).toBeNull();
  });
});
