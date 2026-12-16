'use client';

import { SettingItemTab } from '@tuturuuu/ui/custom/settings-item-tab';
import { SettingsSection } from '@tuturuuu/ui/custom/settings-section';
import { useTranslations } from 'next-intl';
import { useId } from 'react';
import type { ActivityPlacementPreference } from '../stage-layout/activity-open';
import type { ActivityPlacementControl } from '../stage-layout/use-activity-placement-preference';
import { SegmentedToggle, SegmentedToggleItem } from './segmented-toggle';

const ASK = 'ask';

/** Ask every time, Only this or Alongside, as one segmented choice. */
function PlacementOptions({
  control,
  labelledBy,
  describedBy,
  className,
}: {
  control?: ActivityPlacementControl;
  labelledBy: string;
  describedBy?: string;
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
      aria-describedby={describedBy}
      className={className}
      disabled={!control}
      value={control?.value ?? ASK}
      onValueChange={(next) => {
        if (!next) return;
        const option = options.find((entry) => (entry.value ?? ASK) === next);
        if (option) control?.onChange(option.value);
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
 * overview, or as a settings row. Both bind the same stored choice, which
 * belongs to one person in one meeting.
 */
export function ActivityPlacementSetting({
  control,
  variant,
}: {
  /** Absent outside a meeting, where there is nothing to remember it for. */
  control?: ActivityPlacementControl;
  variant: 'bar' | 'row';
}) {
  const t = useTranslations('meet.call.activity_placement');
  const settings = useTranslations('meet.settings');
  const id = useId();
  if (variant === 'row')
    return (
      <SettingsSection title={settings('sections.personal')}>
        <SettingItemTab
          title={<span id={id}>{t('pref_label')}</span>}
          description={
            control ? undefined : (
              <span id={`${id}-reason`}>{settings('reasons.in_meeting')}</span>
            )
          }
          controlWidth="lg"
        >
          <PlacementOptions
            control={control}
            labelledBy={id}
            describedBy={control ? undefined : `${id}-reason`}
          />
        </SettingItemTab>
      </SettingsSection>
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
