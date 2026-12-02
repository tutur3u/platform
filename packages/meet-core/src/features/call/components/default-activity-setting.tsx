'use client';

import { useTranslations } from 'next-intl';
import { useId } from 'react';
import { useMeetCallUx } from '../prejoin/use-meet-call-ux';
import { toolActivityId } from '../stage-layout/activity-ids';
import { mergedKindOf } from '../stage-layout/merged-activities';
import { MeetSettingsCard, MeetSettingsHeading } from './meet-settings-card';
import { MeetSettingSelect } from './meet-setting-select';

const NONE = 'none';

/**
 * Host setting: the activity that is already open for everyone who joins.
 * "None" clears it; people already in the call keep what they have open.
 * With Meet UX v2 the pen board and the private timer carry the merged
 * Whiteboard and Timer names; the stored ids stay what the room accepts.
 */
export function DefaultActivitySetting({
  value,
  tools,
  onChange,
}: {
  /** The room's `defaultActivity` (`tool:<id>`), or none. */
  value?: string | null;
  /** The registered tools to offer; `label` is a message key or text. */
  tools: readonly { id: string; label: string }[];
  onChange: (activityId: string | null) => void;
}) {
  const t = useTranslations('meet.call.activities_settings');
  const root = useTranslations();
  const activitiesT = useTranslations('meet.call.activities');
  const merged = useMeetCallUx();
  const id = useId();
  const options = tools.map((tool) => {
    const activityId = toolActivityId(tool.id);
    const kind = merged ? mergedKindOf(activityId) : null;
    return {
      value: activityId,
      label: kind
        ? activitiesT(`merged.${kind}`)
        : root.has(tool.label)
          ? root(tool.label)
          : tool.label,
    };
  });
  const current = options.some((option) => option.value === value)
    ? (value as string)
    : NONE;
  return (
    <MeetSettingsCard>
      <MeetSettingsHeading
        id={id}
        title={t('default_activity')}
        description={t('default_activity_hint')}
      />
      <MeetSettingSelect
        ariaLabelledBy={id}
        value={current}
        placeholder={t('default_activity_none')}
        options={[
          { value: NONE, label: t('default_activity_none') },
          ...options,
        ]}
        onValueChange={(next) => onChange(next === NONE ? null : next)}
      />
    </MeetSettingsCard>
  );
}
