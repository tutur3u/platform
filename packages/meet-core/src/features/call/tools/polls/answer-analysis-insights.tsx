'use client';

import { CircleAlert, ThumbsUp, TrendingUp } from '@tuturuuu/icons';
import { cn } from '@tuturuuu/utils/format';
import { useTranslations } from 'next-intl';
import type { ComponentType } from 'react';

const TONES = {
  success: { frame: 'bg-success/10', accent: 'text-success' },
  warning: { frame: 'bg-warning/10', accent: 'text-warning' },
  info: { frame: 'bg-info/10', accent: 'text-info' },
} as const;

function InsightCard({
  title,
  items,
  icon: Icon,
  tone,
}: {
  title: string;
  items: readonly string[];
  icon: ComponentType<{ className?: string; 'aria-hidden'?: boolean }>;
  tone: keyof typeof TONES;
}) {
  if (!items.length) return null;
  const { frame, accent } = TONES[tone];
  return (
    <section
      className={cn('flex min-w-0 flex-col gap-1.5 rounded-lg p-3', frame)}
    >
      <h5
        className={cn('flex items-center gap-1.5 font-medium text-xs', accent)}
      >
        <Icon aria-hidden className="size-3.5 shrink-0" />
        {title}
      </h5>
      <ul className="list-disc space-y-1 pl-4">
        {items.map((item, index) => (
          <li key={`${index}-${item}`} className="wrap-break-word">
            {item}
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * Strengths, gaps and trends as tinted cards in the status colours, each
 * shown in full: they wrap and grow with the report, never clipped. Empty
 * lists leave no card.
 */
export function AnalysisInsights({
  strengths,
  gaps,
  trends,
}: {
  strengths: readonly string[];
  gaps: readonly string[];
  trends: readonly string[];
}) {
  const t = useTranslations('meet.call.polls');
  if (strengths.length + gaps.length + trends.length === 0) return null;
  return (
    <div className="grid gap-2 @md:grid-cols-2">
      <InsightCard
        title={t('analysis_strengths')}
        items={strengths}
        icon={ThumbsUp}
        tone="success"
      />
      <InsightCard
        title={t('analysis_gaps')}
        items={gaps}
        icon={CircleAlert}
        tone="warning"
      />
      <InsightCard
        title={t('analysis_trends')}
        items={trends}
        icon={TrendingUp}
        tone="info"
      />
    </div>
  );
}
