'use client';

import {
  MEET_JOIN_QR_PIN_PRESETS_MINUTES,
  MEET_JOIN_QR_PLACEMENTS,
  type MeetJoinQrPlacement,
} from '@tuturuuu/realtime/meet';
import { SettingsSection } from '@tuturuuu/ui/custom/settings-section';
import { useTranslations } from 'next-intl';
import { ActivityPlacementSetting } from '../../call/components/activity-placement-setting';
import { LIVE_ACTIVITIES_FEATURE } from '../../call/lib/live-activities-state';
import { useMeetCallUx } from '../../call/prejoin/use-meet-call-ux';
import { toolActivityId } from '../../call/stage-layout/activity-ids';
import { mergedKindOf } from '../../call/stage-layout/merged-activities';
import { SCENARIO_TOOL_ID } from '../../call/stage-layout/use-join-activity';
import { meetTools } from '../../call/tools/registry';
import { SelectSetting, SwitchSetting } from '../setting-rows';
import { useSettingSource } from '../setting-source';
import type { SettingValues } from '../setting-values';
import type { MeetSettingsSurface } from '../surface';

const MODES = ['hosts', 'showcase', 'everyone'] as const;
const NONE = 'none';

/** Scenario practice opens only in its own rooms, never as a saved default. */
const openingTools = meetTools.filter((tool) => tool.id !== SCENARIO_TOOL_ID);

/**
 * The activity names to offer. With the redesigned call the pen board and the
 * private timer carry the merged Whiteboard and Timer names; the stored ids
 * stay what the room accepts.
 */
function useOpeningActivities() {
  const root = useTranslations();
  const t = useTranslations('meet.call.activities');
  const merged = useMeetCallUx();
  return openingTools.map((tool) => {
    const value = toolActivityId(tool.id);
    const kind = merged ? mergedKindOf(value) : null;
    return {
      value,
      label: kind
        ? t(`merged.${kind}`)
        : root.has(tool.label)
          ? root(tool.label)
          : tool.label,
    };
  });
}

/** Who may open activities and how they open; also shown beside Activities. */
export function ActivityRules() {
  const t = useTranslations('meet.settings');
  const tools = useTranslations('meet.call.room_tools');
  const { supports } = useSettingSource();
  const activities = useOpeningActivities();
  return (
    <SettingsSection>
      <SelectSetting
        setting="advancedTools"
        value={(values) => values.advancedTools}
        options={MODES.map((mode) => ({
          value: mode,
          label: tools(mode),
          description: tools(`${mode}_hint`),
        }))}
        onChange={(next) => ({
          advancedTools: next as SettingValues['advancedTools'],
        })}
      />
      <SwitchSetting setting="navigationAutoAccept" />
      {supports(LIVE_ACTIVITIES_FEATURE) && (
        <SwitchSetting setting="personalActivities" />
      )}
      <SelectSetting
        setting="defaultActivity"
        value={({ defaultActivity }) =>
          activities.some((option) => option.value === defaultActivity)
            ? (defaultActivity as string)
            : NONE
        }
        options={[{ value: NONE, label: t('options.none') }, ...activities]}
        onChange={(next) => ({ defaultActivity: next === NONE ? null : next })}
      />
    </SettingsSection>
  );
}

const PLACEMENT_LABEL = {
  'top-left': 'placement_top_left',
  'top-right': 'placement_top_right',
  center: 'placement_center',
  'bottom-left': 'placement_bottom_left',
  'bottom-right': 'placement_bottom_right',
} as const satisfies Record<MeetJoinQrPlacement, string>;

function JoinQrSettings() {
  const t = useTranslations('meet.settings');
  const qr = useTranslations('meet.call.join_qr');
  const { values } = useSettingSource();
  const custom = values?.joinQrAutoHide;
  const minutes = [
    ...new Set([
      ...MEET_JOIN_QR_PIN_PRESETS_MINUTES,
      ...(custom ? [custom] : []),
    ]),
  ].sort((a, b) => a - b);
  return (
    <SettingsSection title={t('sections.join_qr')}>
      <SwitchSetting setting="joinQrHidden" inverted />
      <SwitchSetting setting="joinQrPinned" />
      <SelectSetting
        setting="joinQrPlacement"
        value={({ joinQrPlacement }) => joinQrPlacement ?? 'bottom-right'}
        options={MEET_JOIN_QR_PLACEMENTS.map((placement) => ({
          value: placement,
          label: qr(PLACEMENT_LABEL[placement]),
        }))}
        onChange={(next) => ({ joinQrPlacement: next as MeetJoinQrPlacement })}
      />
      <SelectSetting
        setting="joinQrAutoHide"
        value={({ joinQrAutoHide }) => String(joinQrAutoHide ?? NONE)}
        options={[
          { value: NONE, label: t('options.never') },
          ...minutes.map((value) => ({
            value: String(value),
            label: t('options.minutes', { minutes: value }),
          })),
        ]}
        onChange={(next) => ({
          joinQrAutoHide: next === NONE ? null : Number(next),
        })}
      />
    </SettingsSection>
  );
}

export function ActivitySettings({ call }: MeetSettingsSurface) {
  const { supports } = useSettingSource();
  return (
    <>
      <ActivityRules />
      {supports('joinQrPin') && <JoinQrSettings />}
      <ActivityPlacementSetting control={call?.placement} variant="row" />
    </>
  );
}
