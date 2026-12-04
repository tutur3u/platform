'use client';

import { Archive } from '@tuturuuu/icons';
import { useTranslations } from 'next-intl';
import {
  SegmentedToggle,
  SegmentedToggleItem,
} from '../../components/segmented-toggle';
import { ToolAction } from '../tool-ui';
import {
  isPollListTab,
  POLL_LIST_TABS,
  type PollListTab,
} from './poll-list-filter';

/**
 * Active, All and Archived poll lists with their counts, and for hosts the
 * bulk action that archives every ended poll. The lists filter one shared
 * region, so this is a single-choice toggle, not tabs with their own panels.
 */
export function PollListTabs({
  tab,
  onTabChange,
  counts,
  endedCount,
  busy,
  onArchiveEnded,
}: {
  tab: PollListTab;
  onTabChange: (tab: PollListTab) => void;
  counts: Record<PollListTab, number>;
  /** Closed polls not archived yet; zero hides the bulk action. */
  endedCount: number;
  busy: boolean;
  /** Present for hosts and room admins only. */
  onArchiveEnded?: () => void;
}) {
  const t = useTranslations('meet.call.polls');
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <SegmentedToggle
        role="radiogroup"
        aria-label={t('tabs_label')}
        data-testid="poll-list-tabs"
        value={tab}
        onValueChange={(value) => {
          if (isPollListTab(value)) onTabChange(value);
        }}
      >
        {POLL_LIST_TABS.map((value) => (
          <SegmentedToggleItem
            key={value}
            value={value}
            aria-label={t(`tab_${value}_label`, { count: counts[value] })}
          >
            {t(`tab_${value}`)}
            <span aria-hidden className="text-muted-foreground tabular-nums">
              {counts[value]}
            </span>
          </SegmentedToggleItem>
        ))}
      </SegmentedToggle>
      {onArchiveEnded && endedCount > 0 && (
        <ToolAction
          icon={Archive}
          label={t('archive_ended', { count: endedCount })}
          disabled={busy}
          onClick={onArchiveEnded}
        />
      )}
    </div>
  );
}
