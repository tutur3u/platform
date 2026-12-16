'use client';

import {
  SettingsSection,
  SettingsSectionBlock,
} from '@tuturuuu/ui/custom/settings-section';
import { useTranslations } from 'next-intl';
import { ClearChatSetting } from '../../call/components/clear-chat-setting';
import { RecordingHistory } from '../../call/components/recording-history';
import { SwitchSetting } from '../setting-rows';
import { useSettingSource } from '../setting-source';
import type { MeetSettingsSurface } from '../surface';

export function ChatSettings({ call, meeting, account }: MeetSettingsSurface) {
  const t = useTranslations('meet.settings');
  const { scope, supports, reason, explain } = useSettingSource();
  const inMeeting = scope === 'meeting';
  const history = supports('chatHistory');
  const clearChat = explain('clearChat');
  const recordings =
    inMeeting &&
    !!meeting &&
    (meeting.host ||
      meeting.recordings === true ||
      call?.room.state.settings.shareRecordings === true);
  return (
    <>
      <SettingsSection title={t('sections.chat')}>
        <SwitchSetting setting="saveChat" />
        {history && <SwitchSetting setting="hideEarlierChat" />}
        {history && (
          <ClearChatSetting
            room={inMeeting ? call?.room : undefined}
            disabled={reason('clearChat') !== null}
            reason={clearChat.own ? t(`reasons.${clearChat.own}`) : undefined}
            describedBy={clearChat.noticeId}
          />
        )}
      </SettingsSection>
      <SettingsSection title={t('sections.recordings')}>
        <SwitchSetting setting="shareRecordings" />
        <SwitchSetting setting="allowParticipantRecording" />
        {recordings && (
          <SettingsSectionBlock>
            <div className="grid gap-3">
              <p className="font-medium text-sm">{t('saved_recordings')}</p>
              <RecordingHistory
                meetingId={meeting.id}
                accountId={account?.id}
              />
            </div>
          </SettingsSectionBlock>
        )}
      </SettingsSection>
    </>
  );
}
