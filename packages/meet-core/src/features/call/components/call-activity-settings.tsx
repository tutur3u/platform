'use client';

import { Label } from '@tuturuuu/ui/label';
import { RadioGroup, RadioGroupItem } from '@tuturuuu/ui/radio-group';
import { useTranslations } from 'next-intl';
import { type ComponentProps, useId } from 'react';
import { LIVE_ACTIVITIES_FEATURE } from '../lib/live-activities-state';
import type { MeetRoomController } from '../lib/room-controller';
import { SCENARIO_TOOL_ID } from '../stage-layout/use-join-activity';
import { meetTools } from '../tools/registry';
import type { RoomToolsMode } from './call-room-tools';
import { DefaultActivitySetting } from './default-activity-setting';
import {
  MeetSettingsCard,
  MeetSettingsHeading,
  MeetSettingsStack,
  MeetSettingsToggle,
} from './meet-settings-card';

const modes = ['hosts', 'showcase', 'everyone'] as const;

/** Scenario practice opens only in dedicated scenario rooms, never as a saved default. */
export const defaultActivityTools = meetTools.filter(
  (tool) => tool.id !== SCENARIO_TOOL_ID
);

/** Settings section: who may open Co-Programming, documents and tools. */
export function CallActivitySettings({
  mode = 'hosts',
  onMode,
  navigationAutoAccept,
  onNavigationAutoAccept,
  defaultActivity,
  onDefaultActivity,
  personalActivities,
  onPersonalActivities,
}: {
  mode?: RoomToolsMode;
  onMode: (mode: RoomToolsMode) => void;
  /** Follow & Summon move people at once; off asks them first. */
  navigationAutoAccept?: boolean;
  onNavigationAutoAccept?: (enabled: boolean) => void;
  /** The activity that opens for everyone who joins (`tool:<id>`). */
  defaultActivity?: string | null;
  onDefaultActivity?: (activityId: string | null) => void;
  /** Rooms with live activities: participants may open one just for them. */
  personalActivities?: boolean;
  onPersonalActivities?: (enabled: boolean) => void;
}) {
  const t = useTranslations('meet.call.room_tools');
  const settingsT = useTranslations('meet.call.activities_settings');
  const id = useId();
  return (
    <MeetSettingsStack>
      <MeetSettingsCard>
        <MeetSettingsHeading
          id={id}
          title={t('visibility')}
          description={t('visibility_hint')}
        />
        <RadioGroup
          aria-labelledby={id}
          value={mode}
          onValueChange={(value) => {
            const next = modes.find((entry) => entry === value);
            if (next) onMode(next);
          }}
          className="gap-3"
        >
          {modes.map((entry) => (
            <Label
              key={entry}
              htmlFor={`${id}-${entry}`}
              className="flex min-h-11 cursor-pointer items-start gap-3 rounded-xl border p-4 font-normal has-[[data-state=checked]]:border-foreground hover:bg-accent"
            >
              <RadioGroupItem
                id={`${id}-${entry}`}
                value={entry}
                className="mt-0.5 shrink-0"
              />
              <span className="grid gap-1 text-sm">
                <span className="font-medium">{t(entry)}</span>
                <span className="text-muted-foreground">
                  {t(`${entry}_hint`)}
                </span>
              </span>
            </Label>
          ))}
        </RadioGroup>
      </MeetSettingsCard>
      {onNavigationAutoAccept && (
        <MeetSettingsCard>
          <MeetSettingsToggle
            id={`${id}-navigation`}
            label={settingsT('navigation_auto_accept')}
            hint={settingsT('navigation_auto_accept_hint')}
            checked={navigationAutoAccept !== false}
            onCheckedChange={onNavigationAutoAccept}
          />
        </MeetSettingsCard>
      )}
      {onPersonalActivities && (
        <MeetSettingsCard>
          <MeetSettingsToggle
            id={`${id}-personal`}
            label={settingsT('personal')}
            checked={personalActivities !== false}
            onCheckedChange={onPersonalActivities}
          />
        </MeetSettingsCard>
      )}
      {onDefaultActivity && (
        <DefaultActivitySetting
          value={defaultActivity}
          tools={defaultActivityTools}
          onChange={onDefaultActivity}
        />
      )}
    </MeetSettingsStack>
  );
}

/** Activity visibility settings bound to the room, for Settings and Activities. */
export function roomActivitySettings(room: MeetRoomController): ComponentProps<
  typeof CallActivitySettings
> & {
  onNavigationAutoAccept: (enabled: boolean) => void;
} {
  return {
    mode: room.state.settings.advancedTools,
    onMode: (advancedTools) => room.updateSettings({ advancedTools }),
    navigationAutoAccept: room.state.settings.navigationAutoAccept !== false,
    onNavigationAutoAccept: (navigationAutoAccept) =>
      room.updateSettings({ navigationAutoAccept }),
    defaultActivity: room.state.settings.defaultActivity,
    onDefaultActivity: (defaultActivity) =>
      room.updateSettings({ defaultActivity }),
    ...(room.state.settingsFeatures?.includes(LIVE_ACTIVITIES_FEATURE)
      ? {
          personalActivities: room.state.settings.personalActivities !== false,
          onPersonalActivities: (personalActivities: boolean) =>
            room.updateSettings({ personalActivities }),
        }
      : {}),
  };
}
