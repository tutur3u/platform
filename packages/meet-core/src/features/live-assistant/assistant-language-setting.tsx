'use client';
import { Languages } from '@tuturuuu/icons';
import {
  isMeetRoomAdmin,
  MEET_ASSISTANT_LANGUAGES,
  type MeetAssistantLanguage,
  meetAssistantLanguageFromLocale,
  meetAssistantLanguageSchema,
  resolveMeetAssistantLanguage,
} from '@tuturuuu/realtime/meet';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useMemo, useRef } from 'react';
import {
  MeetSettingsCard,
  MeetSettingsHeading,
} from '../call/components/meet-settings-card';
import { MeetSettingSelect } from '../call/components/meet-setting-select';
import type { MeetRoomController } from '../call/lib/room-controller';

/** Localized language label, falling back to the catalog's English name. */
export function assistantLanguageLabel(
  code: MeetAssistantLanguage,
  locale: string
) {
  const fallback =
    MEET_ASSISTANT_LANGUAGES.find((language) => language.code === code)?.name ??
    code;
  try {
    const name = new Intl.DisplayNames([locale], { type: 'language' }).of(
      code.startsWith('cmn') ? 'zh-CN' : code
    );
    return name && name !== code ? name : fallback;
  } catch {
    return fallback;
  }
}

/** Whether the room's realtime Worker stores the meeting language. */
export function roomSupportsAssistantLanguage(
  state: Pick<MeetRoomController['state'], 'settingsFeatures'>
) {
  return state.settingsFeatures?.includes('assistantLanguage') ?? false;
}

/**
 * Whoever can invite or control Mira's room voice sets its language: the host
 * and room co-hosts (event-room co-hosts and host-assigned room admins).
 */
export function canSetAssistantLanguage(
  state: Pick<MeetRoomController['state'], 'role' | 'classRole' | 'ended'>
) {
  return (
    !state.ended &&
    isMeetRoomAdmin({
      role: state.role ?? 'speaker',
      roomAdmin: state.classRole === 'cohost',
    })
  );
}

/**
 * The meeting language a host's or co-host's device stores for a connected
 * room that has none: the language of that person's locale. Undefined when
 * the room already has one, cannot store it, or this person cannot set it
 * yet: the room accepts the setting only from an admin who is present.
 */
export function roomLanguageToStore(
  state: Pick<
    MeetRoomController['state'],
    | 'role'
    | 'classRole'
    | 'ended'
    | 'settings'
    | 'settingsFeatures'
    | 'selfUserId'
    | 'participants'
  >,
  connected: boolean,
  locale: string
) {
  if (
    !connected ||
    !state.selfUserId ||
    !state.participants[state.selfUserId] ||
    !canSetAssistantLanguage(state) ||
    !roomSupportsAssistantLanguage(state) ||
    state.settings?.assistantLanguage !== undefined
  )
    return undefined;
  const hostPresent = Object.values(state.participants).some(
    (participant) => participant.role === 'host'
  );
  if (state.role !== 'host' && hostPresent) return undefined;
  return meetAssistantLanguageFromLocale(locale);
}

/**
 * Stores one room language the first time a host or co-host opens a room
 * without one, so every Mira text output (notes, activities, poll analysis)
 * follows the stored language instead of each viewer's own locale.
 */
export function useStoredRoomLanguage(
  room: Pick<
    MeetRoomController,
    'state' | 'connectionStatus' | 'updateSettings'
  >
) {
  const locale = useLocale();
  const language = roomLanguageToStore(
    room.state,
    room.connectionStatus === 'open',
    locale
  );
  const { updateSettings } = room;
  const pending = useRef(false);
  useEffect(() => {
    if (!language || pending.current) return;
    pending.current = true;
    const clearPending = () => {
      pending.current = false;
    };
    void Promise.resolve(updateSettings({ assistantLanguage: language })).then(
      clearPending,
      clearPending
    );
  }, [language, updateSettings]);
}

/**
 * Mira's meeting language. Hosts and co-hosts choose it; everyone else sees it.
 * Unset, it shows the default the viewer's own locale would give a new session.
 */
export function AssistantLanguageSetting({
  room,
  canManage,
}: {
  room: MeetRoomController;
  canManage: boolean;
}) {
  const t = useTranslations('meet.live');
  const locale = useLocale();
  const value = resolveMeetAssistantLanguage(
    room.state.settings?.assistantLanguage,
    locale
  );
  const options = useMemo(
    () =>
      MEET_ASSISTANT_LANGUAGES.map(({ code }) => ({
        value: code,
        label: assistantLanguageLabel(code, locale),
      })),
    [locale]
  );
  return (
    <MeetSettingsCard aria-labelledby="meet-assistant-language-title">
      <MeetSettingsHeading
        id="meet-assistant-language-title"
        icon={<Languages className="size-4" />}
        title={t('language')}
        description={`${t('language_hint')} ${t(
          canManage ? 'language_applies_next' : 'language_readonly'
        )}`}
      />
      <MeetSettingSelect
        ariaLabel={t('language')}
        className="sm:w-72"
        value={value}
        disabled={!canManage}
        placeholder={t('language')}
        options={options}
        onValueChange={(next) => {
          const parsed = meetAssistantLanguageSchema.safeParse(next);
          if (parsed.success)
            void room.updateSettings({ assistantLanguage: parsed.data });
        }}
      />
    </MeetSettingsCard>
  );
}
