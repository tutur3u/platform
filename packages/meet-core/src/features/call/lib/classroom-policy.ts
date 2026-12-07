import 'server-only';
import { MEETING_APP } from '@tuturuuu/meet-core/runtime';
import {
  getClassroomParticipantCap as resolve,
  getMeetRoomCapacityLimits as resolveRoomLimits,
  MeetClassroomPolicyError,
} from '@tuturuuu/utils/meet-classroom-policy';
import { MeetCallAccessError } from './call-access';
export async function getClassroomParticipantCap(
  meetingId: string,
  wsId: string
) {
  if (MEETING_APP !== 'meet') return undefined;
  try {
    return await resolve(meetingId, wsId);
  } catch (error) {
    if (error instanceof MeetClassroomPolicyError)
      throw new MeetCallAccessError(error.status, error.message, error.code);
    throw error;
  }
}

export async function getMeetRoomCapacityLimits(
  meetingId: string,
  wsId: string,
  parley = MEETING_APP === 'parley'
) {
  try {
    return await resolveRoomLimits({
      meetingId,
      wsId,
      mode: 'call',
      parley,
    });
  } catch (error) {
    if (error instanceof MeetClassroomPolicyError)
      throw new MeetCallAccessError(error.status, error.message, error.code);
    throw error;
  }
}
