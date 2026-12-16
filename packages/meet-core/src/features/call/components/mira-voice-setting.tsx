'use client';

import { SettingItemTab } from '@tuturuuu/ui/custom/settings-item-tab';
import { SettingsSection } from '@tuturuuu/ui/custom/settings-section';
import { Label } from '@tuturuuu/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@tuturuuu/ui/select';
import { useTranslations } from 'next-intl';
import { useId } from 'react';
import { liveVoiceSchema } from '../../live-assistant/contracts';
import {
  setLiveVoice,
  useLiveSession,
  useLiveVoice,
} from '../../live-assistant/live-session-store';

/**
 * Mira's spoken voice for this device's next private assistant session, in
 * the meeting settings' Mira page. A live session keeps the voice it started
 * with, so the choice locks until that session ends.
 */
export function MiraVoiceSetting({
  meetingId,
  accountId,
}: {
  /** The call this person is in, if any. */
  meetingId?: string;
  accountId: string;
}) {
  const t = useTranslations('meet.live');
  const id = useId();
  const voice = useLiveVoice();
  const session = useLiveSession(meetingId ?? '', accountId);
  const locked =
    !!session && !['idle', 'error', 'ended'].includes(session.status);
  return (
    <SettingsSection>
      <SettingItemTab
        title={<Label htmlFor={id}>{t('voice')}</Label>}
        description={locked ? t('voice_locked') : undefined}
        controlWidth="sm"
      >
        <Select
          value={voice}
          disabled={locked}
          onValueChange={(value) => setLiveVoice(liveVoiceSchema.parse(value))}
        >
          <SelectTrigger id={id}>
            <SelectValue placeholder={t('voice_placeholder')} />
          </SelectTrigger>
          <SelectContent>
            {liveVoiceSchema.options.map((name) => (
              <SelectItem key={name} value={name}>
                {name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </SettingItemTab>
    </SettingsSection>
  );
}
