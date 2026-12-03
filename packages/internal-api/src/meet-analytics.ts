import {
  encodePathSegment,
  getInternalApiClient,
  type InternalApiClientOptions,
} from './client';

export type MeetAnalyticsParticipants =
  | {
      kind: 'recorded';
      points: { at: string; members: number; guests: number }[];
      peak: number;
      people: number;
      bucketMinutes: number;
      truncated: boolean;
    }
  /** Attendance is not recorded for this deployment. */
  | { kind: 'not_recorded' };

export type MeetAnalyticsActivity = {
  kind: string;
  title: string;
  lastUsedAt: string;
};

/** Aggregate meeting analytics for hosts and room admins; no names. */
export type MeetAnalyticsResponse = {
  participants: MeetAnalyticsParticipants;
  activities: MeetAnalyticsActivity[];
};

export function readMeetAnalytics(
  meetingId: string,
  options?: InternalApiClientOptions
) {
  return getInternalApiClient(options).json<MeetAnalyticsResponse>(
    `/api/meet-call/${encodePathSegment(meetingId)}/analytics`,
    { cache: 'no-store' }
  );
}
