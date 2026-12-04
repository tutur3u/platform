'use client';

import {
  MEET_ASSISTANT_LANGUAGES,
  type MeetAssistantLanguage,
  meetAssistantLanguageSchema,
} from '@tuturuuu/realtime/meet';
import { SettingItemTab } from '@tuturuuu/ui/custom/settings-item-tab';
import { Label } from '@tuturuuu/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@tuturuuu/ui/select';
import { Switch } from '@tuturuuu/ui/switch';
import { useLocale, useTranslations } from 'next-intl';
import { useId } from 'react';
import { assistantLanguageLabel } from '../live-assistant/assistant-language-setting';
import type { EffectiveRoomDefaults } from './settings';

export type MeetSettingsValues = {
  roomDefaults: EffectiveRoomDefaults;
  roomMiraEnabled: boolean;
};

type BooleanPreset = {
  [K in keyof EffectiveRoomDefaults]-?: EffectiveRoomDefaults[K] extends
    | boolean
    | undefined
    ? K
    : never;
}[keyof EffectiveRoomDefaults];

/** The switch presets of each section, in reading order. */
export const MEET_SETTINGS_SECTIONS = {
  joining: ['skipLobby', 'allowAnonymousGuests', 'publicLinkPreview'],
  media: ['micsLocked', 'camerasLocked', 'screensLocked'],
  records: [
    'saveChat',
    'shareNotes',
    'shareNotesAfterMeeting',
    'shareRecordings',
    'allowParticipantRecording',
  ],
} as const satisfies Record<string, readonly BooleanPreset[]>;

/** Presets that carry a one-line condition under their title. */
const DESCRIBED = new Set<string>(['allowAnonymousGuests', 'viewersByDefault']);

export function PresetSwitch({
  name,
  checked,
  disabled,
  onChange,
}: {
  name: BooleanPreset | 'roomMiraEnabled';
  checked: boolean;
  disabled: boolean;
  onChange: (checked: boolean) => void;
}) {
  const t = useTranslations('meet.workspace_settings');
  const id = useId();
  return (
    <SettingItemTab
      title={<Label htmlFor={id}>{t(`fields.${name}`)}</Label>}
      description={
        DESCRIBED.has(name) || name === 'roomMiraEnabled'
          ? t(`fields.${name}_hint`)
          : undefined
      }
      layout="compact"
    >
      <Switch
        id={id}
        checked={checked}
        disabled={disabled}
        onCheckedChange={onChange}
      />
    </SettingItemTab>
  );
}

const ROOM_SIZES = ['10', '25', '50', '100'] as const;
const PLAN_LIMIT = 'plan';

export function RoomSizeSelect({
  value,
  disabled,
  onChange,
}: {
  value: number | undefined;
  disabled: boolean;
  onChange: (value: number | undefined) => void;
}) {
  const t = useTranslations('meet.workspace_settings');
  const id = useId();
  const current = value ? String(value) : PLAN_LIMIT;
  // A size saved through the API that the list does not offer stays visible.
  const options: readonly string[] =
    current === PLAN_LIMIT ||
    (ROOM_SIZES as readonly string[]).includes(current)
      ? ROOM_SIZES
      : [...ROOM_SIZES, current];
  return (
    <SettingItemTab
      title={<Label htmlFor={id}>{t('fields.maxParticipants')}</Label>}
      controlWidth="sm"
    >
      <Select
        value={current}
        disabled={disabled}
        onValueChange={(next) =>
          onChange(next === PLAN_LIMIT ? undefined : Number(next))
        }
      >
        <SelectTrigger id={id} className="w-full">
          <SelectValue placeholder={t('choose')} />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={PLAN_LIMIT}>{t('plan_limit')}</SelectItem>
          {options.map((size) => (
            <SelectItem key={size} value={size}>
              {t('people', { count: Number(size) })}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </SettingItemTab>
  );
}

const TOOL_MODES = ['hosts', 'showcase', 'everyone'] as const;

export function ActivityVisibilitySelect({
  value,
  disabled,
  onChange,
}: {
  value: EffectiveRoomDefaults['advancedTools'];
  disabled: boolean;
  onChange: (value: EffectiveRoomDefaults['advancedTools']) => void;
}) {
  const t = useTranslations('meet.workspace_settings');
  const tools = useTranslations('meet.call.room_tools');
  const id = useId();
  return (
    <SettingItemTab
      title={<Label htmlFor={id}>{tools('visibility')}</Label>}
      controlWidth="md"
    >
      <Select
        value={value}
        disabled={disabled}
        onValueChange={(next) =>
          onChange(next as EffectiveRoomDefaults['advancedTools'])
        }
      >
        <SelectTrigger id={id} className="w-full">
          <SelectValue placeholder={t('choose')} />
        </SelectTrigger>
        <SelectContent>
          {TOOL_MODES.map((mode) => (
            <SelectItem key={mode} value={mode}>
              {tools(mode)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </SettingItemTab>
  );
}

const PERSONAL_LANGUAGE = 'personal';

/**
 * The language new meetings start with. Unset, each person's Mira follows
 * their own locale until a host picks a room language.
 */
export function RoomLanguageSelect({
  value,
  disabled,
  onChange,
}: {
  value: MeetAssistantLanguage | undefined;
  disabled: boolean;
  onChange: (value: MeetAssistantLanguage | undefined) => void;
}) {
  const t = useTranslations('meet.workspace_settings');
  const locale = useLocale();
  const id = useId();
  return (
    <SettingItemTab
      title={<Label htmlFor={id}>{t('fields.assistantLanguage')}</Label>}
      controlWidth="md"
    >
      <Select
        value={value ?? PERSONAL_LANGUAGE}
        disabled={disabled}
        onValueChange={(next) => {
          const parsed = meetAssistantLanguageSchema.safeParse(next);
          onChange(parsed.success ? parsed.data : undefined);
        }}
      >
        <SelectTrigger id={id} className="w-full">
          <SelectValue placeholder={t('choose')} />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={PERSONAL_LANGUAGE}>
            {t('fields.assistantLanguage_personal')}
          </SelectItem>
          {MEET_ASSISTANT_LANGUAGES.map(({ code }) => (
            <SelectItem key={code} value={code}>
              {assistantLanguageLabel(code, locale)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </SettingItemTab>
  );
}
