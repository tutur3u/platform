import type { MeetAiRefusal } from './meet-ai-refusal';
import type { MeetTranscriptUnavailableReason } from './meet-transcript';
import {
  encodePathSegment,
  getInternalApiClient,
  type InternalApiClientOptions,
} from './client';

export type MeetAiNotes = {
  incomplete: boolean;
  summary: string;
  decisions: string[];
  actionItems: {
    task: string;
    owner: string | null;
    ownerId?: string | null;
    dueDate: string | null;
  }[];
  openQuestions: string[];
  calendarSuggestions?: Array<{
    title: string;
    evidence: string;
    timeText: string | null;
    startLocal: string | null;
    endLocal: string | null;
    timezone: string | null;
  }>;
};
export type MeetAiChunk = {
  id: string;
  sequence: number;
  start_seconds: number;
  duration_seconds: number;
  status: string;
  transcript: string | null;
  erased?: boolean;
  speaker?:
    | {
        accountId: string;
        displayName?: string;
        label?: string;
        kind: 'microphone' | 'shared_audio';
      }
    | { selector: string; kind: 'microphone' | 'shared_audio'; label?: string }
    | null;
  segments?: Array<
    | { erased: true }
    | {
        speaker: NonNullable<MeetAiChunk['speaker']> | null;
        kind: 'microphone' | 'shared_audio';
        startSeconds: number;
        transcript: string;
      }
  >;
  cost_usd: number | null;
};
export type MeetAiSession = {
  id: string;
  /** Session host; null once the host's profile is deleted. */
  user_id: string | null;
  created_at: string;
  ended_at: string | null;
  notes_started_at: string | null;
  notes_status: string;
  notes: MeetAiNotes | null;
  notes_cost_usd: number | null;
};
export type MeetAiState = {
  /** False when the transcript cannot run here; absent on older servers. */
  available?: boolean;
  /** Why it cannot run, so the panel can say who can turn it on. */
  unavailableReason?: MeetTranscriptUnavailableReason;
  configured: boolean;
  canManage: boolean;
  sessions: MeetAiSession[];
  chunks: MeetAiChunk[];
  model: string;
  transcriptionCostUsd: number | null;
  notesCostUsd: number | null;
  estimatedCostUsd: number | null;
  unpricedRequests: number | null;
  inputTokens: number | null;
  outputTokens: number | null;
};
const path = (wsId: string, meetingId: string) =>
  `/api/meet-ai/${encodePathSegment(wsId)}/${encodePathSegment(meetingId)}`;

export function getMeetAiState(
  wsId: string,
  meetingId: string,
  options?: InternalApiClientOptions
) {
  return getInternalApiClient(options).json<MeetAiState>(
    path(wsId, meetingId),
    {
      cache: 'no-store',
    }
  );
}
export function updateMeetAiSession(
  wsId: string,
  meetingId: string,
  payload: {
    action: 'start' | 'finish';
    sessionId?: string;
    expectedChunks?: number;
    captureIncomplete?: boolean;
    timezone?: string;
    notesLanguage?: 'en' | 'vi';
  },
  options?: InternalApiClientOptions
) {
  return getInternalApiClient(options).json<{ sessionId: string }>(
    path(wsId, meetingId),
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }
  );
}
export type MeetAiDraft = {
  sessionId: string;
  /** Completed transcript chunks the draft covers. */
  basedOnChunks: number;
  notes: MeetAiNotes | null;
  notices?: string[];
  providerWarning?: MeetAiRefusal;
};
/** Live notes for the host's running session; nothing is stored. */
export function draftMeetAiNotes(
  wsId: string,
  meetingId: string,
  payload: {
    sessionId: string;
    timezone?: string;
    notesLanguage?: 'en' | 'vi';
  },
  options?: InternalApiClientOptions
) {
  return getInternalApiClient(options).json<MeetAiDraft>(
    path(wsId, meetingId),
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'draft', ...payload }),
    }
  );
}
export function uploadMeetAiChunk(
  wsId: string,
  meetingId: string,
  data: FormData,
  options?: InternalApiClientOptions,
  signal?: AbortSignal
) {
  const batched = data.has('sources');
  return getInternalApiClient(options).json<MeetAiChunk>(
    `${path(wsId, meetingId)}/chunks`,
    {
      method: 'POST',
      body: data,
      signal,
      query: batched ? { audioBatch: '1' } : undefined,
      headers: batched ? { 'X-Meet-Audio-Batch': '1' } : undefined,
    }
  );
}

export function updateMeetNotesSharing(
  wsId: string,
  meetingId: string,
  settings: { shareNotes?: boolean; shareNotesAfterMeeting?: boolean }
) {
  return getInternalApiClient().json<{ updated: boolean }>(
    path(wsId, meetingId),
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'sharing', ...settings }),
    }
  );
}

export {
  createMeetFollowup,
  getMeetFollowupConflicts,
  getMeetFollowupContext,
  type MeetFollowupContext,
  type MeetFollowupInput,
} from './meet-followups';
