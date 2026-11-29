'use client';
import type { MeetRealtimePresence } from '@tuturuuu/realtime/meet';
import { useTranslations } from 'next-intl';
import { useCallback } from 'react';
import { useSurfaceLabel } from './use-room-navigation';
import { meetParticipantName } from '../lib/participant-identity';
import { viewOfActivity } from '../stage-layout/activity-ids';

/**
 * Where each person is, from room presence: following someone in the call,
 * or inside an activity. Nothing for people on the stage.
 */
export function useParticipantLocation(
  participants: readonly MeetRealtimePresence[]
) {
  const t = useTranslations('meet.call.people_panel');
  const surfaceLabel = useSurfaceLabel();
  return useCallback(
    (person: MeetRealtimePresence): string | undefined => {
      const leader = person.followingUserId
        ? participants.find((p) => p.userId === person.followingUserId)
        : undefined;
      if (leader)
        return t('following', {
          name: meetParticipantName(leader.displayName, leader),
        });
      const view = viewOfActivity(person.activeActivityId ?? null);
      return view
        ? t('in_activity', { activity: surfaceLabel(view) })
        : undefined;
    },
    [participants, t, surfaceLabel]
  );
}
