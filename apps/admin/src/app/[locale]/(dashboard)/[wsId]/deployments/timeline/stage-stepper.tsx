'use client';

import {
  TIMELINE_STAGES,
  type TimelineStage,
} from '@tuturuuu/internal-api/infrastructure';
import { cn } from '@tuturuuu/utils/format';
import { useTranslations } from 'next-intl';
import { stageIndex } from './timeline-model';

/**
 * Five segments, queued through live. Done segments fill, the current one is
 * marked, and future ones keep a visible outline. A text line repeats the
 * position so the bar is never the only signal.
 */
export function StageStepper({
  stage,
  failed = false,
}: {
  stage: TimelineStage | null;
  /** The deployment stopped at `stage`. */
  failed?: boolean;
}) {
  const t = useTranslations('deployments.timeline');
  const current = stageIndex(stage);
  const next = TIMELINE_STAGES[current + 1];
  return (
    <div className="space-y-1.5">
      <ol aria-hidden className="grid grid-cols-5 gap-1">
        {TIMELINE_STAGES.map((item, index) => (
          <li
            key={item}
            className={cn(
              'h-1.5 rounded-full border',
              index < current && 'border-info bg-info',
              index === current &&
                (failed
                  ? 'border-destructive bg-destructive'
                  : 'border-info bg-info/40'),
              index > current && 'border-input bg-transparent'
            )}
          />
        ))}
      </ol>
      <p className="text-muted-foreground text-xs">
        {current < 0
          ? t('stepper.unknown')
          : failed
            ? t('stepper.failed_at', {
                step: current + 1,
                total: TIMELINE_STAGES.length,
                stage: t(`stages.${TIMELINE_STAGES[current]}`),
              })
            : next
              ? t('stepper.step', {
                  step: current + 1,
                  total: TIMELINE_STAGES.length,
                  stage: t(`stages.${TIMELINE_STAGES[current]}`),
                  next: t(`stages.${next}`),
                })
              : t('stepper.done')}
      </p>
    </div>
  );
}
