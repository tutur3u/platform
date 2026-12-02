'use client';
import { Languages } from '@tuturuuu/icons';
import {
  isMeetRoomAdmin,
  MEET_ASSISTANT_LANGUAGES,
  type MeetAssistantLanguage,
  meetAssistantLanguageSchema,
  resolveMeetAssistantLanguage,
} from '@tuturuuu/realtime/meet';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@tuturuuu/ui/select';
import { useLocale, useTranslations } from 'next-intl';
import { useMemo } from 'react';
import {
  MeetSettingsCard,
  MeetSettingsHeading,
} from '../call/components/meet-settings-card';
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
        code,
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
      <Select
        value={value}
        disabled={!canManage}
        onValueChange={(next) => {
          const parsed = meetAssistantLanguageSchema.safeParse(next);
          if (parsed.success)
            void room.updateSettings({ assistantLanguage: parsed.data });
        }}
      >
        <SelectTrigger aria-label={t('language')} className="w-full sm:w-72">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {options.map(({ code, label }) => (
            <SelectItem key={code} value={code}>
              {label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </MeetSettingsCard>
  );
}
