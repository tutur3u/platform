'use client';

import { MiraVoiceSetting } from '../../call/components/mira-voice-setting';
import { MeetMemorySettings } from '../../live-assistant/memory-settings';
import { MiraAllowSetting } from '../../live-assistant/mira-allow-setting';
import type { MeetSettingsSurface } from '../surface';
import { SignInMessage } from './sign-in-message';

/** How Mira works with this person, in every meeting. */
export function MyMiraPage({ account, call, meeting }: MeetSettingsSurface) {
  if (!account) return <SignInMessage />;
  const meetingId = call ? meeting?.id : undefined;
  return (
    <>
      <MiraAllowSetting
        key={account.id}
        accountId={account.id}
        meetingId={meetingId}
      />
      <MiraVoiceSetting accountId={account.id} meetingId={meetingId} />
      <MeetMemorySettings userId={account.id} />
    </>
  );
}
