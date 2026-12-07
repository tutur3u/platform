'use client';

import type { LiveParleySnapshot } from '@tuturuuu/realtime/meet';
import { Badge } from '@tuturuuu/ui/badge';
import { ToggleGroup, ToggleGroupItem } from '@tuturuuu/ui/toggle-group';
import { useTranslations } from 'next-intl';

export type LiveParleyPhase = NonNullable<LiveParleySnapshot['phase']>;

export const PARLEY_PHASES = ['briefing', 'live', 'debrief'] as const;

const isPhase = (value: string): value is LiveParleyPhase =>
  (PARLEY_PHASES as readonly string[]).includes(value);

/**
 * The scenario's phase. Hosts and co-hosts move it between briefing, live
 * roleplay and debrief; everyone else reads it.
 */
export function ParleyPhase({
  phase,
  onChange,
}: {
  phase: LiveParleyPhase;
  /** Present only for hosts and co-hosts. */
  onChange?: (phase: LiveParleyPhase) => void;
}) {
  const t = useTranslations('meet.call.live_activities.parley');
  if (!onChange)
    return (
      <Badge variant="outline" aria-label={t('phase_label')}>
        {t(`phases.${phase}`)}
      </Badge>
    );
  return (
    <ToggleGroup
      type="single"
      variant="segmented"
      aria-label={t('phase_label')}
      value={phase}
      onValueChange={(next) =>
        isPhase(next) && next !== phase && onChange(next)
      }
    >
      {PARLEY_PHASES.map((entry) => (
        <ToggleGroupItem key={entry} value={entry}>
          {t(`phases.${entry}`)}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}
