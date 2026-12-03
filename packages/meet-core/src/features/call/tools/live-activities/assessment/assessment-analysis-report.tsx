'use client';

import type { MeetAssessmentAnalysis } from '@tuturuuu/internal-api/meet-live-activities';
import { Badge } from '@tuturuuu/ui/badge';
import { useTranslations } from 'next-intl';

/** Message keys for the left-out band; the exact number never leaves the room. */
const WITHHELD_BAND = { '<5': 'few', '5-9': 'some', '10+': 'many' } as const;

const DIFFICULTY_BADGE = {
  easy: 'success',
  medium: 'warning',
  hard: 'error',
} as const;

function List({ title, lines }: { title: string; lines: string[] }) {
  if (!lines.length) return null;
  return (
    <div className="flex flex-col gap-1">
      <p className="font-medium text-xs">{title}</p>
      <ul className="flex list-disc flex-col gap-1 ps-5 text-sm">
        {lines.map((line) => (
          <li key={line} className="wrap-break-word">
            {line}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Mira's summary, per-question difficulty, misconceptions and next steps. */
export function AssessmentAnalysisReport({
  analysis,
  items,
}: {
  analysis: MeetAssessmentAnalysis;
  items: Array<{ id: string; prompt: string }>;
}) {
  const t = useTranslations('meet.call.live_activities.assessment.analysis');
  const byId = new Map(analysis.items.map((item) => [item.id, item]));
  return (
    <div className="flex flex-col gap-3">
      <p className="wrap-break-word text-sm">{analysis.summary}</p>
      {analysis.withheld !== 'none' && (
        <p className="text-muted-foreground text-xs">
          {t('withheld', { band: WITHHELD_BAND[analysis.withheld] })}
        </p>
      )}
      <ol aria-label={t('breakdown')} className="flex flex-col gap-2">
        {items.map((item, index) => {
          const read = byId.get(item.id);
          if (!read) return null;
          return (
            <li
              key={item.id}
              className="flex flex-col gap-1.5 rounded-xl bg-muted/40 p-3"
            >
              <div className="flex items-start gap-2">
                <p className="min-w-0 flex-1 wrap-break-word font-medium text-sm">
                  {index + 1}. {item.prompt}
                </p>
                <Badge variant={DIFFICULTY_BADGE[read.difficulty]}>
                  {t(`difficulty_${read.difficulty}`)}
                </Badge>
              </div>
              {read.note && (
                <p className="wrap-break-word text-muted-foreground text-sm">
                  {read.note}
                </p>
              )}
              <List title={t('misconceptions')} lines={read.misconceptions} />
            </li>
          );
        })}
      </ol>
      <List
        title={t('common_misconceptions')}
        lines={analysis.misconceptions}
      />
      <List title={t('follow_ups')} lines={analysis.followUps} />
    </div>
  );
}
