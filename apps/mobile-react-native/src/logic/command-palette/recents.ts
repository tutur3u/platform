// Matches apps/mobile/lib/features/command_palette/palette_repository.dart, palette_cubit.dart, command_palette_host.dart, and palette_view.dart

import type { PaletteEntry } from './types';

export const MAX_PALETTE_RECENTS = 8;

/** Normalizes a stored recents list: trims, deduplicates preserving first occurrence, caps at 8. */
export function normalizePaletteRecents(rawIds: readonly string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const id of rawIds) {
    const trimmed = id.trim();
    if (trimmed.length === 0 || seen.has(trimmed)) continue;
    seen.add(trimmed);
    result.push(trimmed);
    if (result.length >= MAX_PALETTE_RECENTS) break;
  }
  return result;
}

/**
 * Records a chosen palette command ID at the front of the recents list (max 8, unique).
 * Search-result entries (`group === 'search'`) are never added to recents.
 */
export function rememberPaletteChoice(
  existingIds: readonly string[],
  entry: Pick<PaletteEntry, 'id' | 'group'>
): string[] {
  if (entry.group === 'search') {
    return normalizePaletteRecents(existingIds);
  }
  const trimmedId = entry.id.trim();
  if (trimmedId.length === 0) {
    return normalizePaletteRecents(existingIds);
  }
  return normalizePaletteRecents([trimmedId, ...existingIds]);
}

/**
 * Cycles the highlighted command index with wrap-around modulo `itemCount`.
 * Returns -1 when `itemCount <= 0`.
 */
export function cyclePaletteSelectionIndex(
  currentIndex: number,
  delta: number,
  itemCount: number
): number {
  if (itemCount <= 0) return -1;
  const normalizedCurrent =
    currentIndex < 0 || currentIndex >= itemCount ? 0 : currentIndex;
  return (((normalizedCurrent + delta) % itemCount) + itemCount) % itemCount;
}
