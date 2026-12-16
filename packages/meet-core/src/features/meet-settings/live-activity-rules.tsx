'use client';

import { useId } from 'react';
import type { MeetRoomController } from '../call/lib/room-controller';
import { ActivityRules } from './sections/activities';
import { SettingSourceProvider } from './setting-source';
import { useMeetingSource } from './use-meeting-source';

/** The meeting's activity rules, beside the activities they apply to. */
export function LiveActivityRules({
  meetingId,
  room,
}: {
  meetingId: string;
  room: MeetRoomController;
}) {
  const source = useMeetingSource(
    {
      meeting: { id: meetingId, host: room.state.role === 'host' },
      call: { room },
    },
    true
  );
  return (
    <SettingSourceProvider source={source} settings={[]} noticeId={useId()}>
      <ActivityRules />
    </SettingSourceProvider>
  );
}
