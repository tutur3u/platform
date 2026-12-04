'use client';

import type { ProjectedPollAnalysis } from '@tuturuuu/realtime/meet/room-polls';
import { Badge } from '@tuturuuu/ui/badge';
import {
  Progress,
  type ProgressTone,
  progressCategoryTone,
  progressToneClass,
} from '@tuturuuu/ui/progress';
import { cn } from '@tuturuuu/utils/format';
import { useTranslations } from 'next-intl';
import { AnswerNamesTooltip } from './answer-names-tooltip';

type Verdict = ProjectedPollAnalysis['data']['clusters'][number]['verdict'];
const VERDICT_PROGRESS_TONE = {
  correct: 'success',
  partial: 'caution',
  incorrect: 'critical',
  other: 'neutral',
} as const satisfies Record<Verdict, ProgressTone>;

export type AnalysisRow = {
  key: string;
  label: string;
  description: string;
  verdict: Verdict;
  ids: string[];
  count: number;
  /** Unclassified and Not in sample: counted, but never a group. */
  remainder?: boolean;
};

/**
 * Each row's bar tone: the verdict's status colour for a question with an
 * answer key, a categorical chart colour per theme without one, and a muted
 * bar for answers outside every group.
 */
export function analysisRowTone(
  row: AnalysisRow,
  index: number,
  framing: 'correctness' | 'themes'
): ProgressTone {
  if (row.remainder) return 'muted';
  return framing === 'themes'
    ? progressCategoryTone(index)
    : VERDICT_PROGRESS_TONE[row.verdict];
}

/** The single largest group, when one group leads the others. */
export function leadingRow(rows: readonly AnalysisRow[]) {
  const groups = rows.filter((row) => !row.remainder);
  if (groups.length < 2) return undefined;
  const [first, second] = [...groups].sort((a, b) => b.count - a.count);
  return first && second && first.count > second.count ? first.key : undefined;
}

/**
 * The key themes at a glance under the summary: a chip per theme with its
 * colour and count, largest first, so a teacher can scan the room's answers
 * before reading each group.
 */
export function AnalysisThemeChips({
  rows,
  framing,
}: {
  rows: readonly AnalysisRow[];
  framing: 'correctness' | 'themes';
}) {
  const t = useTranslations('meet.call.polls');
  if (framing !== 'themes') return null;
  const themes = rows
    .map((row, index) => ({ row, tone: analysisRowTone(row, index, framing) }))
    .filter(({ row }) => !row.remainder && row.count > 0)
    .sort((a, b) => b.row.count - a.row.count);
  if (themes.length < 2) return null;
  return (
    <ul
      aria-label={t('analysis_key_themes')}
      className="flex flex-wrap gap-1.5"
    >
      {themes.map(({ row, tone }) => (
        <li
          key={row.key}
          className="flex min-w-0 max-w-full items-center gap-1.5 rounded-full border bg-background px-2.5 py-1 text-xs"
        >
          <span
            aria-hidden
            className={cn(
              'size-2 shrink-0 rounded-full',
              progressToneClass(tone)
            )}
          />
          <span className="min-w-0 truncate font-medium">{row.label}</span>
          <span className="shrink-0 text-muted-foreground tabular-nums">
            {row.count}
          </span>
        </li>
      ))}
    </ul>
  );
}

/**
 * One row per answer group: its label, count and share of the analysed
 * answers, a bar in the group's colour, and the description. The largest
 * group carries a Top badge.
 */
export function AnalysisGroupRows({
  rows,
  framing,
  names,
  total,
  tally,
}: {
  rows: readonly AnalysisRow[];
  framing: 'correctness' | 'themes';
  names: ProjectedPollAnalysis['names'];
  /** The analysed total each share is of. */
  total: number;
  tally: (count: number) => string;
}) {
  const t = useTranslations('meet.call.polls');
  if (!rows.length) return null;
  const top = leadingRow(rows);
  return (
    <ul
      className="flex flex-col gap-3"
      aria-label={t(
        framing === 'themes' ? 'analysis_themes' : 'analysis_groups'
      )}
    >
      {rows.map((row, index) => (
        <li key={row.key} className="flex flex-col gap-1.5">
          <div className="flex items-start justify-between gap-3">
            <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
              <span className="wrap-break-word font-medium">{row.label}</span>
              {row.key === top && (
                <Badge variant="success" size="sm">
                  {t('top_badge')}
                </Badge>
              )}
            </span>
            <span className="shrink-0 text-muted-foreground text-xs tabular-nums">
              <AnswerNamesTooltip names={names} ids={row.ids}>
                {tally(row.count)}
              </AnswerNamesTooltip>
            </span>
          </div>
          <Progress
            aria-label={row.label}
            value={(row.count / Math.max(1, total)) * 100}
            track="muted"
            grow
            indicatorTone={analysisRowTone(row, index, framing)}
          />
          {row.description && (
            <p className="wrap-break-word text-muted-foreground text-xs">
              {row.description}
            </p>
          )}
        </li>
      ))}
    </ul>
  );
}
