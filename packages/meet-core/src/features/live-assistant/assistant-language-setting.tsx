'use client';
import {
  isMeetRoomAdmin,
  MEET_ASSISTANT_LANGUAGES,
  type MeetAssistantLanguage,
  meetAssistantLanguageFromLocale,
} from '@tuturuuu/realtime/meet';
import { useLocale } from 'next-intl';
import { useEffect, useRef } from 'react';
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
function roomSupportsAssistantLanguage(
  state: Pick<MeetRoomController['state'], 'settingsFeatures'>
) {
  return state.settingsFeatures?.includes('assistantLanguage') ?? false;
}

/**
 * Whoever can invite or control Mira's room voice sets its language: the host
 * and room co-hosts (event-room co-hosts and host-assigned room admins).
 */
function canSetAssistantLanguage(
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
