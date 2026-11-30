import type { MeetAiRefusal } from './meet-ai-refusal';
import { getInternalApiClient, type InternalApiClientOptions } from './client';
export type MeetPrivateMemory = {
  id: string;
  content: string;
  category: 'preference' | 'fact' | 'project';
  created_at: string;
};
export function readMeetPrivateMemory(options?: InternalApiClientOptions) {
  return getInternalApiClient(options).json<{
    enabled: boolean;
    memories: MeetPrivateMemory[];
  }>('/api/meet-live/memory', { cache: 'no-store' });
}
export function updateMeetPrivateMemory(
  payload:
    | { action: 'settings'; enabled: boolean }
    | {
        action: 'save';
        content: string;
        category: MeetPrivateMemory['category'];
      }
    | { action: 'edit'; id: string; content: string }
    | { action: 'delete'; id: string },
  options?: InternalApiClientOptions
) {
  return getInternalApiClient(options).json<{ ok: boolean }>(
    '/api/meet-live/memory',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }
  );
}

export type MeetLiveVoice = 'Aoede' | 'Kore' | 'Puck' | 'Charon' | 'Fenrir';
type LiveStart = {
  action: 'start';
  audioPolicy?: 'participant-opt-in';
  mode: 'personal' | 'room';
  timezone: string;
  workspaceId?: string;
  voice?: MeetLiveVoice;
};
type LiveConnection = {
  ownerId: string;
  sessionId: string;
  token: string;
  mode: 'personal' | 'room';
};
export function controlMeetLive(
  meetingId: string,
  command: LiveStart | { action: 'resume'; sessionId: string }
): Promise<LiveConnection>;
export function controlMeetLive(
  meetingId: string,
  command: { action: 'stop'; sessionId: string }
): Promise<{ ok: boolean }>;
export function controlMeetLive(
  meetingId: string,
  command: LiveStart | { action: 'resume' | 'stop'; sessionId: string }
) {
  return getInternalApiClient().json<LiveConnection | { ok: boolean }>(
    `/api/meet-live/${encodeURIComponent(meetingId)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(command),
    }
  );
}

export function reviewMeetLiveTool(
  meetingId: string,
  payload: { sessionId: string; reviewId: string; approved: boolean }
) {
  return getInternalApiClient().json<{ ok: boolean }>(
    `/api/meet-live/${encodeURIComponent(meetingId)}/review`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }
  );
}

export type PrivateMiraPolicy = {
  accountId?: string;
  accountConfirmation?: import('./meet-room-mira').MiraAccountConfirmation;
  version: string;
  available: boolean;
  refusal?: MeetAiRefusal;
  unavailableReason?:
    | 'account'
    | 'deployment'
    | 'provider'
    | 'service'
    | 'workspace'
    | 'workspace_disabled';
  choice: {
    choice: 'continue' | 'mute' | 'leave';
    version: string;
    meetingId: string;
    accountId: string;
    recordedAt: number;
    revision: number;
  } | null;
  /** Room-level capabilities for this caller. Each action rechecks its resource. */
  capabilities?: { draft: boolean; editDocs: boolean; suggestCode: boolean };
  /** Present under the redesign: the caller's own share with Private Mira. */
  privateShare?: PrivateMiraShare;
};
export type PrivateMiraShare = { enabled: boolean; revision: number };
export function readPrivateMiraPolicy(meetingId: string) {
  return getInternalApiClient().json<PrivateMiraPolicy>(
    `/api/meet-live/${encodeURIComponent(meetingId)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'policy' }),
    }
  );
}
export function setPrivateMiraChoice(
  meetingId: string,
  version: string,
  choice: 'continue' | 'mute' | 'leave',
  expectedActorId?: string
) {
  return getInternalApiClient().json<PrivateMiraPolicy>(
    `/api/meet-live/${encodeURIComponent(meetingId)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'choice',
        choice,
        version,
        expectedActorId,
      }),
    }
  );
}
/** Shares or stops sharing the caller's own notes and tutor chat. */
export function setPrivateMiraShare(
  meetingId: string,
  enabled: boolean,
  expectedActorId: string
) {
  return getInternalApiClient().json<PrivateMiraShare>(
    `/api/meet-live/${encodeURIComponent(meetingId)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'share', enabled, expectedActorId }),
    }
  );
}
