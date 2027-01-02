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
  return (
    results: (Pick<MergeResult, 'blockedBy'> & { partial?: boolean })[]
  ) => {
    const kinds = new Set(results.flatMap((result) => result.blockedBy ?? []));
    if (kinds.size === 0) return null;
    const texts: string[] = [];
    if (results.some((result) => result.blockedBy?.length && result.partial)) {
      texts.push(t('merge_blocked_partial'));
    }
    // Staff can solve these two themselves, so each has its own sentence.
    if (kinds.delete('different_accounts')) {
      texts.push(t('both_linked_warning'));
    }
    if (kinds.delete('double_marks')) {
      texts.push(t('merge_blocked_double_marks'));
    }
    if (kinds.size > 0) {
      texts.push(
        t('merge_blocked', {
          kinds: [...kinds]
            .map((kind) => t('merge_blocked_kind', { kind }))
            .join(', '),
        })
      );
    }
    return texts.join(' ');
  };
}
