'use client';

import { Eye, Lightbulb, Quote, TriangleAlert } from '@tuturuuu/icons';
import type { ProjectedPollAnalysis } from '@tuturuuu/realtime/meet/room-polls';
import { Badge } from '@tuturuuu/ui/badge';
import { Button } from '@tuturuuu/ui/button';
import { Progress } from '@tuturuuu/ui/progress';
import { cn } from '@tuturuuu/utils/format';
import { useLocale, useTranslations } from 'next-intl';
import {
  analysisBuckets,
  analysisFraming,
  analysisSampled,
} from './answer-analysis-buckets';
import { AnswerAnalysisIllustration } from './answer-analysis-illustration';
import { AnswerNamesTooltip } from './answer-names-tooltip';

type Verdict = ProjectedPollAnalysis['data']['clusters'][number]['verdict'];
export const VERDICT_TONE: Record<Verdict, string> = {
  correct: 'bg-dynamic-green',
  partial: 'bg-dynamic-yellow',
  incorrect: 'bg-dynamic-red',
  other: 'bg-dynamic-gray',
};
const VERDICT_FILL: Record<Verdict, string> = {
  correct: 'fill-dynamic-green',
  partial: 'fill-dynamic-yellow',
  incorrect: 'fill-dynamic-red',
  other: 'fill-dynamic-gray',
};
const VERDICT_PROGRESS_TONE = {
  correct: 'success',
  partial: 'caution',
  incorrect: 'critical',
  other: 'neutral',
} as const satisfies Record<Verdict, string>;
const VERDICTS: Verdict[] = ['correct', 'partial', 'incorrect', 'other'];

function List({ title, items }: { title: string; items: string[] }) {
  if (!items.length) return null;
  return (
    <div className="flex flex-col gap-1">
      <h5 className="font-medium text-foreground text-xs">{title}</h5>
      <ul className="list-disc space-y-1 pl-4 text-muted-foreground">
        {items.map((item, index) => (
          <li key={`${index}-${item}`} className="wrap-break-word">
            {item}
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * The analysis as a teacher reads it: the overall reading, a verdict bar for
 * a question with an answer key (theme groups for one without), answer
 * groups whose counts plus Unclassified and Not in sample equal the analysed
 * total,
 * misconceptions, non-empty strengths and gaps, outstanding answers
 * (anonymous until revealed), next directions and a sketch.
 */
export function AnswerAnalysisReport({
  analysis,
  count,
  canReveal,
  onReveal,
}: {
  analysis: ProjectedPollAnalysis;
  count: number;
  canReveal: boolean;
  onReveal: (responseId: string) => void;
}) {
  const t = useTranslations('meet.call.polls');
  const percent = new Intl.NumberFormat(useLocale(), {
    style: 'percent',
    maximumFractionDigits: 0,
  });
  const { data, names } = analysis;
  const framing = analysisFraming(data.clusters);
  const { groups, unclassified, notInSample } = analysisBuckets(
    data.clusters,
    count,
    analysisSampled(analysis)
  );
  const total = Math.max(1, count);
  const top = Math.max(
    1,
    unclassified,
    notInSample,
    ...groups.map((group) => group.count)
  );
  const remainder = [
    {
      key: 'unclassified',
      label: t('analysis_unclassified'),
      count: unclassified,
    },
    {
      key: 'not-in-sample',
      label: t('analysis_not_in_sample'),
      count: notInSample,
    },
  ].filter(({ count: n }) => n > 0);
  const byVerdict = VERDICTS.map((verdict) => {
    const ids = groups
      .filter((group) => group.verdict === verdict)
      .flatMap((group) => group.ids);
    return { verdict, ids, count: ids.length };
  }).filter(({ count: n }) => n > 0);
  const verdictSegments = byVerdict.reduce<
    { verdict: Verdict; x: number; width: number }[]
  >((segments, { verdict, count: n }) => {
    const last = segments.at(-1);
    segments.push({ verdict, x: last ? last.x + last.width : 0, width: n });
    return segments;
  }, []);
  const legend = [
    ...byVerdict.map(({ verdict, ids, count: n }) => ({
      key: verdict,
      label: t(`verdict.${verdict}`),
      tone: VERDICT_TONE[verdict],
      ids,
      count: n,
    })),
    ...remainder.map((item) => ({
      ...item,
      tone: 'bg-muted-foreground/30',
      ids: [],
    })),
  ];
  // Model labels can repeat or match a fixed label, so rows are keyed by
  // their position or their fixed role, never by label alone.
  const rows = [
    ...groups.map((group, index) => ({
      ...group,
      key: `group-${index}-${group.label}`,
    })),
    ...remainder.map((item) => ({
      ...item,
      description: '',
      verdict: 'other' as const,
      ids: [],
    })),
  ];
  const tally = (n: number) =>
    t('tally', { count: n, share: percent.format(n / total) });
  return (
    <div className="flex flex-col gap-4 text-sm">
      <p className="wrap-break-word">{data.summary}</p>
      {framing === 'correctness' && (
        <div className="flex flex-col gap-1.5">
          <div
            role="img"
            aria-label={legend
              .map((item) => `${item.label} ${item.count}`)
              .join(', ')}
            className="flex h-3 overflow-hidden rounded-full bg-muted"
          >
            <svg
              aria-hidden
              className="block size-full"
              viewBox={`0 0 ${total} 1`}
              preserveAspectRatio="none"
            >
              {verdictSegments.map(({ verdict, x, width }) => (
                <rect
                  key={verdict}
                  className={VERDICT_FILL[verdict]}
                  x={x}
                  width={width}
                  height={1}
                />
              ))}
            </svg>
          </div>
          <ul className="flex flex-wrap gap-x-3 gap-y-1 text-muted-foreground text-xs">
            {legend.map((item) => (
              <li key={item.key} className="flex items-center gap-1.5">
                <span
                  aria-hidden
                  className={cn('size-2 rounded-full', item.tone)}
                />
                <AnswerNamesTooltip names={names} ids={item.ids}>
                  {item.label} · {tally(item.count)}
                </AnswerNamesTooltip>
              </li>
            ))}
          </ul>
        </div>
      )}
      {rows.length > 0 && (
        <ul
          className="flex flex-col gap-2.5"
          aria-label={t(
            framing === 'themes' ? 'analysis_themes' : 'analysis_groups'
          )}
        >
          {rows.map((group) => (
            <li key={group.key} className="flex flex-col gap-1">
              <div className="flex items-baseline justify-between gap-3">
                <span className="min-w-0 wrap-break-word font-medium">
                  {group.label}
                </span>
                <span className="shrink-0 text-muted-foreground text-xs tabular-nums">
                  <AnswerNamesTooltip names={names} ids={group.ids}>
                    {tally(group.count)}
                  </AnswerNamesTooltip>
                </span>
              </div>
              <Progress
                aria-label={group.label}
                value={(group.count / top) * 100}
                indicatorTone={
                  framing === 'themes'
                    ? 'neutral'
                    : VERDICT_PROGRESS_TONE[group.verdict]
                }
              />
              {group.description && (
                <p className="wrap-break-word text-muted-foreground text-xs">
                  {group.description}
                </p>
              )}
            </li>
          ))}
        </ul>
      )}
      {data.misconceptions.length > 0 && (
        <div className="flex flex-col gap-1.5 rounded-lg bg-dynamic-red/10 p-3">
          <h5 className="flex items-center gap-1.5 font-medium text-dynamic-red text-xs">
            <TriangleAlert aria-hidden className="size-3.5" />
            {t('analysis_misconceptions')}
          </h5>
          <ul className="space-y-1">
            {data.misconceptions.map((item, index) => (
              <li
                key={`${index}-${item.text}`}
                className="flex justify-between gap-3"
              >
                <span className="min-w-0 wrap-break-word">{item.text}</span>
                <span className="shrink-0 text-muted-foreground tabular-nums">
                  <AnswerNamesTooltip names={names} ids={item.responseIds}>
                    {item.responseIds.length}
                  </AnswerNamesTooltip>
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {data.strengths.length + data.gaps.length + data.trends.length > 0 && (
        <div className="grid gap-3 @md:grid-cols-2">
          <List title={t('analysis_strengths')} items={data.strengths} />
          <List title={t('analysis_gaps')} items={data.gaps} />
          <List title={t('analysis_trends')} items={data.trends} />
        </div>
      )}
      {data.highlights.length > 0 && (
        <div className="flex flex-col gap-2">
          <h5 className="font-medium text-xs">{t('analysis_highlights')}</h5>
          {data.highlights.map(({ responseId, reason }, index) => (
            <figure
              key={responseId}
              className="flex flex-col gap-1.5 rounded-lg border p-3"
            >
              <blockquote className="flex gap-2 wrap-break-word">
                <Quote
                  aria-hidden
                  className="size-4 shrink-0 text-muted-foreground"
                />
                <span className="whitespace-pre-wrap">
                  {analysis.quotes[responseId] ?? ''}
                </span>
              </blockquote>
              <figcaption className="flex flex-wrap items-center gap-2 text-muted-foreground text-xs">
                <Badge variant="secondary">
                  {analysis.authors[responseId] ??
                    t('analysis_student', { number: index + 1 })}
                </Badge>
                <span className="min-w-0 flex-1 wrap-break-word">{reason}</span>
                {canReveal && !analysis.authors[responseId] && (
                  <Button
                    size="sm"
                    variant="ghost"
                    shape="pill"
                    className="h-7"
                    onClick={() => onReveal(responseId)}
                  >
                    <Eye aria-hidden className="size-3.5" />
                    {t('analysis_reveal')}
                  </Button>
                )}
              </figcaption>
            </figure>
          ))}
        </div>
      )}
      {data.nextSteps.length > 0 && (
        <div className="flex flex-col gap-1.5 rounded-lg bg-dynamic-blue/10 p-3">
          <h5 className="flex items-center gap-1.5 font-medium text-dynamic-blue text-xs">
            <Lightbulb aria-hidden className="size-3.5" />
            {t('analysis_next')}
          </h5>
          <ul className="list-disc space-y-1 pl-4">
            {data.nextSteps.map((step, index) => (
              <li key={`${index}-${step}`} className="wrap-break-word">
                {step}
              </li>
            ))}
          </ul>
        </div>
      )}
      {data.illustration && (
        <AnswerAnalysisIllustration illustration={data.illustration} />
      )}
    </div>
  );
}
