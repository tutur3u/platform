'use client';

import { Button } from '@tuturuuu/ui/button';
import { useTranslations } from 'next-intl';
import { useId } from 'react';
import type { ActivityPlacementPreference } from '../stage-layout/activity-open';
import type { ActivityPlacementControl } from '../stage-layout/use-activity-placement-preference';
import { MeetSettingsCard } from './meet-settings-card';

/** Ask every time, Only this or Alongside, as one segmented choice. */
function PlacementOptions({
  control,
  labelledBy,
}: {
  control: ActivityPlacementControl;
  labelledBy: string;
}) {
  const t = useTranslations('meet.call.activity_placement');
  const options: { value: ActivityPlacementPreference; label: string }[] = [
    { value: null, label: t('pref_ask') },
    { value: 'only', label: t('pref_only') },
    { value: 'alongside', label: t('pref_alongside') },
  ];
  return (
    <div
      role="group"
      aria-labelledby={labelledBy}
      className="flex flex-wrap gap-1"
    >
      {options.map((option) => {
        const selected = control.value === option.value;
        return (
          <Button
            key={option.value ?? 'ask'}
            type="button"
            size="compact"
            variant={selected ? 'secondary' : 'ghost'}
            aria-pressed={selected}
            onClick={() => control.onChange(option.value)}
          >
            {option.label}
          </Button>
        );
      })}
    </div>
  );
}

/**
 * "When opening another activity" as a slim bar above the Activities
 * overview, or as a Settings card. Both bind the same stored choice.
 */
export function ActivityPlacementSetting({
  control,
  variant,
}: {
  control: ActivityPlacementControl;
  variant: 'bar' | 'card';
}) {
  const t = useTranslations('meet.call.activity_placement');
  const id = useId();
  if (variant === 'card')
    return (
      <MeetSettingsCard className="gap-3">
        <h3 id={id} className="font-semibold text-sm">
          {t('pref_label')}
        </h3>
        <PlacementOptions control={control} labelledBy={id} />
      </MeetSettingsCard>
    );
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border bg-card/50 px-3.5 py-2.5">
      <span id={id} className="text-muted-foreground text-xs">
        {t('pref_label')}
      </span>
      <PlacementOptions control={control} labelledBy={id} />
    </div>
  );
}
