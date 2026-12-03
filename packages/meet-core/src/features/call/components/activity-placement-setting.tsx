'use client';

import { useTranslations } from 'next-intl';
import { useId } from 'react';
import type { ActivityPlacementPreference } from '../stage-layout/activity-open';
import type { ActivityPlacementControl } from '../stage-layout/use-activity-placement-preference';
import { MeetSettingsCard } from './meet-settings-card';
import { SegmentedToggle, SegmentedToggleItem } from './segmented-toggle';

const ASK = 'ask';

/** Ask every time, Only this or Alongside, as one segmented choice. */
function PlacementOptions({
  control,
  labelledBy,
  className,
}: {
  control: ActivityPlacementControl;
  labelledBy: string;
  className?: string;
}) {
  const t = useTranslations('meet.call.activity_placement');
  const options: { value: ActivityPlacementPreference; label: string }[] = [
    { value: null, label: t('pref_ask') },
    { value: 'only', label: t('pref_only') },
    { value: 'alongside', label: t('pref_alongside') },
  ];
  return (
    <SegmentedToggle
      aria-labelledby={labelledBy}
      className={className}
      value={control.value ?? ASK}
      onValueChange={(next) => {
        if (!next) return;
        const option = options.find((entry) => (entry.value ?? ASK) === next);
        if (option) control.onChange(option.value);
      }}
    >
      {options.map((option) => (
        <SegmentedToggleItem
          key={option.value ?? ASK}
          value={option.value ?? ASK}
        >
          {option.label}
        </SegmentedToggleItem>
      ))}
    </SegmentedToggle>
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
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 rounded-xl border bg-card p-3 sm:pl-4">
      <span id={id} className="font-medium text-sm">
        {t('pref_label')}
      </span>
      <PlacementOptions
        control={control}
        labelledBy={id}
        className="sm:w-auto"
      />
    </div>
  );
}
