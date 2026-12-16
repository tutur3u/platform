import { encodePathSegment, getInternalApiClient } from './client';

/** Why the meeting transcript and notes cannot run. */
export type MeetTranscriptUnavailableReason =
  | 'disabled'
  | 'workspace'
  | 'audience'
  | 'error';

export type MeetTranscriptConsent =
  | { available: false; reason?: MeetTranscriptUnavailableReason }
  | {
      available: true;
      version: string;
      choice: 'allow' | 'decline' | null;
      fence: {
        ready: boolean;
        blockedReason?: 'retirement_timeout';
        pending: number;
        declined: number;
        admitted: number;
      };
      /** The host's transcript session is running. */
      active: boolean;
      activeSince: number | null;
      stoppedSessionId?: string;
      /** Room capture revision recorded with a consent choice. */
      captureRevision?: number;
    };

const consentPath = (meetingId: string) =>
  `/api/meet-call/${encodePathSegment(meetingId)}/transcript-consent`;

export function readMeetTranscriptConsent(meetingId: string) {
  return getInternalApiClient().json<MeetTranscriptConsent>(
    consentPath(meetingId),
    { cache: 'no-store' }
  );
}

export function setMeetTranscriptChoice(
  meetingId: string,
  choice: 'allow' | 'decline',
  version: string,
  sessionId?: string | null
) {
  return getInternalApiClient().json<MeetTranscriptConsent>(
    consentPath(meetingId),
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ choice, version, sessionId }),
    }
  );
}

/** Meeting workspace plan information suitable for invited participants. */
export type MeetingWorkspaceTier = {
  tier: 'FREE' | 'PLUS' | 'PRO' | 'ENTERPRISE';
  /** Hosting workspace name, populated only for members of that workspace. */
  workspaceName?: string;
  /** Included features. Individual access and room controls apply separately. */
  features: {
    liveTranscription: boolean;
    mira: boolean;
    liveAssessments: boolean;
  };
};

export function getMeetingWorkspaceTier(
  meetingId: string,
  signal?: AbortSignal
) {
  return getInternalApiClient().json<MeetingWorkspaceTier>(
    `/api/meet-call/${encodePathSegment(meetingId)}/workspace-tier`,
    { cache: 'no-store', signal }
  );
}
