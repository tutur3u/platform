// Matches apps/mobile/lib/features/command_palette/palette_entry.dart, palette_catalog.dart, and palette_repository.dart

import type {
  PaletteEntry,
  PaletteMatchScore,
  PaletteRecord,
  PaletteSearchResult,
} from './types';

export const PALETTE_SEARCH_DEBOUNCE_MS = 300;
export const MAX_PALETTE_SEARCH_RESULTS = 12;

const WORD_BOUNDARY_RE = /[^\p{L}\p{N}]+/gu;
const SPACING_RE = /\s+/g;

/** Trims, lowercases, and collapses internal whitespace runs to a single space. */
export function normalizePaletteQuery(value: string): string {
  return value.trim().toLowerCase().replace(SPACING_RE, ' ');
}

/**
 * Scores how strongly `text` matches `query`:
 * - 3: empty query or prefix match at start of normalized candidate
 * - 2: prefix match immediately after a Unicode non-letter/non-number word boundary
 * - 1: ordered subsequence match across code units
 * - 0: no match (excluded)
 */
export function paletteMatchScore(
  text: string,
  query: string
): PaletteMatchScore {
  const candidate = normalizePaletteQuery(text);
  const needle = normalizePaletteQuery(query);
  if (needle.length === 0 || candidate.startsWith(needle)) {
    return 3;
  }

  WORD_BOUNDARY_RE.lastIndex = 0;
  let match: RegExpExecArray | null = WORD_BOUNDARY_RE.exec(candidate);
  while (match !== null) {
    const boundaryEnd = match.index + match[0].length;
    if (candidate.startsWith(needle, boundaryEnd)) {
      return 2;
    }
    match = WORD_BOUNDARY_RE.exec(candidate);
  }

  let needleIndex = 0;
  for (let i = 0; i < candidate.length; i++) {
    if (candidate.charCodeAt(i) === needle.charCodeAt(needleIndex)) {
      needleIndex++;
      if (needleIndex === needle.length) {
        return 1;
      }
    }
  }

  return 0;
}

/**
 * Filters out zero-score items and ranks remaining items by score descending,
 * preserving original encounter order for equal scores.
 */
export function rankPaletteMatches<T>(
  items: readonly T[],
  score: (item: T) => number
): T[] {
  const scored: Array<{
    readonly item: T;
    readonly score: number;
    readonly index: number;
  }> = [];
  for (let index = 0; index < items.length; index++) {
    const item = items[index];
    if (item === undefined) continue;
    const itemScore = score(item);
    if (itemScore > 0) {
      scored.push({ item, score: itemScore, index });
    }
  }
  scored.sort((a, b) =>
    b.score !== a.score ? b.score - a.score : a.index - b.index
  );
  return scored.map((entry) => entry.item);
}

/**
 * Ranks static command entries:
 * - Non-empty query: matches and ranks by label score descending.
 * - Empty query: promotes matching `recentIds` (in recency order) under group
 *   `'recent'`, followed by the remaining catalog entries in original order.
 */
export function rankPaletteCommands(
  entries: readonly PaletteEntry[],
  query: string,
  recentIds: readonly string[]
): PaletteEntry[] {
  const normalized = normalizePaletteQuery(query);
  if (normalized.length > 0) {
    return rankPaletteMatches(entries, (entry) =>
      paletteMatchScore(entry.label, normalized)
    );
  }

  const byId = new Map<string, PaletteEntry>();
  for (const entry of entries) {
    byId.set(entry.id, entry);
  }

  const promoted: PaletteEntry[] = [];
  for (const recentId of recentIds) {
    const found = byId.get(recentId);
    if (found === undefined) continue;
    byId.delete(recentId);
    promoted.push({ ...found, group: 'recent' });
  }

  return [...promoted, ...byId.values()];
}

/**
 * Computes the ranking score for a searchable workspace record (task or note):
 * title score up to 3, body-only matches capped at 1 so title matches win.
 */
export function paletteRecordMatchScore(
  record: Pick<PaletteRecord, 'title' | 'searchableBody'>,
  query: string
): PaletteMatchScore {
  const titleScore = paletteMatchScore(record.title, query);
  const bodyScore = Math.min(
    1,
    paletteMatchScore(record.searchableBody, query)
  ) as PaletteMatchScore;
  return titleScore >= bodyScore ? titleScore : bodyScore;
}

/**
 * Ranks tasks and notes against `query`, capping at `MAX_PALETTE_SEARCH_RESULTS` (12)
 * and flagging `failed: true` when either source failed (`null`) while preserving
 * results from the source that succeeded.
 */
export function searchPaletteRecords(input: {
  readonly query: string;
  readonly tasks: readonly PaletteRecord[] | null;
  readonly notes: readonly PaletteRecord[] | null;
  readonly limit?: number;
}): PaletteSearchResult {
  const limit = Math.max(
    0,
    Math.trunc(input.limit ?? MAX_PALETTE_SEARCH_RESULTS)
  );
  const combined: readonly PaletteRecord[] = [
    ...(input.tasks ?? []),
    ...(input.notes ?? []),
  ];
  const ranked = rankPaletteMatches(combined, (record) =>
    paletteRecordMatchScore(record, input.query)
  ).slice(0, limit);

  return {
    records: ranked,
    failed: input.tasks === null || input.notes === null,
  };
}
