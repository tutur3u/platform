/**
 * Pure helpers behind the flashcard deck manager and card editor. Decks are
 * persisted activity instances; their manager-only settings (archive flag,
 * position, last saved room progress) live in the instance metadata beside
 * the cards, so every write merges instead of replacing.
 */

export type DeckCard = { front: string; back: string };

/**
 * Room totals saved on a deck when the room leaves it. Only aggregates are
 * kept: no participant or guest identifiers are stored with the deck.
 */
export type DeckProgressSnapshot = {
  /** People who marked at least one card known. */
  participants: number;
  /** People who marked every card known. */
  mastered: number;
  /** Known marks across everyone. */
  known: number;
  /** Cards in the deck. */
  total: number;
  savedAt: string;
};

type DeckLike = { id: string; metadata: Record<string, unknown> };

export const FLASHCARD_FRONT_MAX = 200;
export const FLASHCARD_BACK_MAX = 400;

/** Whether a deck was archived; archived decks keep their data. */
export function isDeckArchived(metadata: Record<string, unknown>): boolean {
  return metadata.archived === true;
}

/** The manager-chosen position of a deck, if one was set. */
export function deckPosition(metadata: Record<string, unknown>): number | null {
  const value = metadata.position;
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/** The cards a saved deck holds, skipping malformed entries. */
export function deckCards(metadata: Record<string, unknown>): DeckCard[] {
  const list = Array.isArray(metadata.cards) ? metadata.cards : [];
  return list.flatMap((card) =>
    card &&
    typeof card === 'object' &&
    typeof (card as DeckCard).front === 'string' &&
    typeof (card as DeckCard).back === 'string'
      ? [{ front: (card as DeckCard).front, back: (card as DeckCard).back }]
      : []
  );
}

/** The room progress saved on a deck the last time the room left it. */
export function deckProgress(
  metadata: Record<string, unknown>
): DeckProgressSnapshot | null {
  const value = metadata.progress as DeckProgressSnapshot | undefined;
  if (!value || typeof value !== 'object') return null;
  const counts = [value.participants, value.mastered, value.known, value.total];
  return counts.every((count) => typeof count === 'number' && count >= 0)
    ? value
    : null;
}

/** Room totals from each person's known-card count. */
export function progressTotals(
  entries: readonly { known: number }[],
  total: number,
  savedAt = ''
): DeckProgressSnapshot {
  return {
    participants: entries.length,
    mastered:
      total > 0 ? entries.filter((entry) => entry.known >= total).length : 0,
    known: entries.reduce((sum, entry) => sum + Math.max(0, entry.known), 0),
    total,
    savedAt,
  };
}

/**
 * Decks in manager order: positioned decks first by position, the rest in the
 * order the server listed them. Archived decks are left out.
 */
export function orderedDecks<T extends DeckLike>(decks: readonly T[]): T[] {
  return decks
    .map((deck, index) => ({ deck, index }))
    .filter(({ deck }) => !isDeckArchived(deck.metadata))
    .sort((a, b) => {
      const pa = deckPosition(a.deck.metadata);
      const pb = deckPosition(b.deck.metadata);
      if (pa !== null && pb !== null && pa !== pb) return pa - pb;
      if (pa !== null && pb === null) return -1;
      if (pa === null && pb !== null) return 1;
      return a.index - b.index;
    })
    .map(({ deck }) => deck);
}

/** Archived decks, for an archive view to list and restore. */
export function archivedDecks<T extends DeckLike>(decks: readonly T[]): T[] {
  return decks.filter((deck) => isDeckArchived(deck.metadata));
}

/** Moves the item at `from` to `to`, clamped to the list. */
export function moveItem<T>(list: readonly T[], from: number, to: number): T[] {
  const next = list.slice();
  if (from < 0 || from >= next.length) return next;
  const target = Math.max(0, Math.min(next.length - 1, to));
  const [item] = next.splice(from, 1);
  next.splice(target, 0, item as T);
  return next;
}

/**
 * The position writes that move deck `id` by `offset` places. Every visible
 * deck gets its index as position so later moves stay stable; decks already
 * at their index are not written again. Only positions are written, never
 * the decks' cards.
 */
export function deckReorderWrites<T extends DeckLike>(
  decks: readonly T[],
  id: string,
  offset: number
): { id: string; position: number }[] {
  const ordered = orderedDecks(decks);
  const from = ordered.findIndex((deck) => deck.id === id);
  if (from < 0) return [];
  const next = moveItem(ordered, from, from + offset);
  return next.flatMap((deck, position) =>
    deckPosition(deck.metadata) === position ? [] : [{ id: deck.id, position }]
  );
}

/** Fisher-Yates shuffle with an injectable random source for tests. */
export function shuffleItems<T>(
  list: readonly T[],
  random: () => number = Math.random
): T[] {
  const next = list.slice();
  for (let index = next.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(random() * (index + 1));
    [next[index], next[swap]] = [next[swap] as T, next[index] as T];
  }
  return next;
}

export type BulkParseResult = {
  cards: DeckCard[];
  /** 1-based numbers of non-empty lines that are not `front | back`. */
  invalidLines: number[];
};

/**
 * Parses pasted cards, one per line as `front | back`. The first `|` splits
 * the sides, so a back may contain more. Blank lines are skipped; a line with
 * an empty side or a side over its limit is reported instead of guessed.
 */
export function parseBulkCards(text: string): BulkParseResult {
  const cards: DeckCard[] = [];
  const invalidLines: number[] = [];
  text.split(/\r?\n/).forEach((line, index) => {
    if (!line.trim()) return;
    const split = line.indexOf('|');
    const front = split < 0 ? '' : line.slice(0, split).trim();
    const back = split < 0 ? '' : line.slice(split + 1).trim();
    if (
      !front ||
      !back ||
      front.length > FLASHCARD_FRONT_MAX ||
      back.length > FLASHCARD_BACK_MAX
    ) {
      invalidLines.push(index + 1);
      return;
    }
    cards.push({ front, back });
  });
  return { cards, invalidLines };
}

/** The room-wide figures for a deck: who studied it and how much they know. */
export function progressSummary(progress: DeckProgressSnapshot | null) {
  if (!progress || progress.participants === 0) return null;
  const percent =
    progress.total > 0
      ? Math.round(
          (progress.known / (progress.participants * progress.total)) * 100
        )
      : 0;
  return {
    participants: progress.participants,
    mastered: progress.mastered,
    percent,
  };
}
