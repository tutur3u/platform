import type { MergeResult } from '@tuturuuu/types/primitives';
import { useTranslations } from 'next-intl';

// Total operations of a single merge: 26 table/column pairs + 4 final phases
export const TOTAL_TABLES = 26;
export const TOTAL_FINAL_PHASES = 4; // phases 2, 3, 4, 5
export const TOTAL_OPS = TOTAL_TABLES + TOTAL_FINAL_PHASES;

// Phase display names for final phases
export const FINAL_PHASE_NAMES: Record<number, string> = {
  2: 'Composite records',
  3: 'Custom fields',
  4: 'Platform link',
  5: 'Final cleanup',
};

/** Names the data that stopped one or more merges, or null when none did. */
export function useMergeBlockedText() {
  const t = useTranslations('ws-users');
  return (results: Pick<MergeResult, 'blockedBy'>[]) => {
    const kinds = new Set(results.flatMap((result) => result.blockedBy ?? []));
    if (kinds.size === 0) return null;
    return t('merge_blocked', {
      kinds: [...kinds]
        .map((kind) => t('merge_blocked_kind', { kind }))
        .join(', '),
    });
  };
}
