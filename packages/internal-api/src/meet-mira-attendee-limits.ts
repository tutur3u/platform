import { encodePathSegment, getInternalApiClient } from './client';

type MiraAttendeeLimitValues = {
  perPerson: number | null;
  perMinute: number | null;
  perMeeting: number | null;
};

export type MiraAttendeeLimitsUpdate =
  | { preset: 'normal' | 'workshop' | 'event' }
  | {
      preset: 'custom';
      limits: { [Key in keyof MiraAttendeeLimitValues]: number };
    }
  | { preset: 'event_staff'; limits?: MiraAttendeeLimitValues };

export type MeetMiraAttendeeLimits = {
  preset: MiraAttendeeLimitsUpdate['preset'];
  limits: MiraAttendeeLimitValues;
  canRaise: boolean;
  canUseStaffTier: boolean;
};

export function getMeetMiraAttendeeLimits(meetingId: string) {
  return getInternalApiClient().json<MeetMiraAttendeeLimits>(
    `/api/meet-call/${encodePathSegment(meetingId)}/mira-room?settings=attendee-limits`
  );
}

export function updateMeetMiraAttendeeLimits(
  meetingId: string,
  settings: MiraAttendeeLimitsUpdate
) {
  return getInternalApiClient().json<MeetMiraAttendeeLimits>(
    `/api/meet-call/${encodePathSegment(meetingId)}/mira-room`,
    { method: 'PATCH', body: JSON.stringify(settings) }
  );
}
