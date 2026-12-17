import { encodePathSegment, getInternalApiClient } from './client';
import type { MeetAiRefusal } from './meet-ai-refusal';

export type MiraAccountConfirmation =
  | 'confirmed'
  | 'required'
  | 'guest'
  | 'unavailable';

/** Room Mira state for the caller; counts only, never identities. */
export type RoomMiraConsent =
  | {
      available: false;
      refusal?: Extract<MeetAiRefusal, { code: 'room_mira_disabled' }>;
      /** The Meet AI switch keeps Mira off in every meeting. */
      off?: 'deployment';
      /**
       * Before admission: room Mira is available here and this is the
       * workspace default for the join box.
       */
      joinDefault?: boolean;
      /**
       * The acceptance revision open now, 0 when none or unknown. The join
       * screen keeps it so a Join state applies only to that acceptance.
       */
      joinRevision?: number;
      /**
       * The caller's own latest choice in this meeting, whatever the
       * revision; absent when unknown. An off keeps the join box unticked.
       */
      joinLastChoice?: 'on' | 'off' | null;
    }
  | {
      available: true;
      version: string;
      /** The current host acceptance, shown to every participant. */
      acceptance: {
        revision: number;
        acceptorName: string;
        capabilities: Array<'chat' | 'captions' | 'notes'>;
        /** Server time the acceptance started, in epoch milliseconds. */
        acceptedAt: number;
        accountConfirmationRequired?: true;
      } | null;
      /** The caller's choice for the current acceptance; null is off. */
      choice: 'on' | 'off' | null;
      /** The caller's latest own choice in this meeting, whatever the revision. */
      lastChoice: 'on' | 'off' | null;
      /** An opt-out waiting for already-admitted sends to settle. */
      pausing: boolean;
      /** The caller may send a room Mira request now. */
      ready: boolean;
      /** The caller may ask Mira to search the web for one question. */
      search?: true;
      /** The caller is the host or a co-host present in the meeting. */
      canAccept: boolean;
      status: { active: boolean; included: number; admitted: number };
      /** Workspace default for the consent tick box. */
      boxTickedByDefault: boolean;
      accountConfirmation?: MiraAccountConfirmation;
      autoJoinBlocked?: boolean;
      /** The notice an `on` must be given under now; absent on older rooms. */
      noticeMode?: 'room' | 'self';
      /** The caller's current `on` was given under the other notice. */
      noticeStale?: boolean;
      /**
       * The caller's `on` is staged and not yet in effect; `choice` still
       * shows the previous state until the room confirms it.
       */
      pending?: boolean;
    };

export type RoomMiraChoiceInput = {
  choice: 'on' | 'off';
  version: string;
  acceptanceRevision: number;
  source: 'join' | 'confirm' | 'toggle';
  expectedActorId?: string;
  /** SHA-256 hex of the exact notice text shown. */
  textHash: string;
  locale: string;
  /**
   * The notice the choice was made under. A room-capture choice omits it so
   * its payload stays the same as before per-speaker meetings.
   */
  noticeMode?: 'room' | 'self';
};

const roomMiraPath = (meetingId: string) =>
  `/api/meet-call/${encodePathSegment(meetingId)}/mira-room`;

export type MeetRoomVoicePhase =
  | 'listening'
  | 'hearing-you'
  | 'thinking'
  | 'speaking';

export type MeetRoomVoice = {
  id: string;
  expiresAt: number;
  mode: 'addressed' | 'proactive';
  muted: boolean;
  speaking: boolean;
  phase?: MeetRoomVoicePhase;
  inputLevel?: number;
  consentedCount?: number;
  slotRevision?: number;
};

export type MeetRoomVoiceControl =
  | { action: 'invite'; mode?: MeetRoomVoice['mode'] }
  | { action: 'mute'; muted: boolean }
  | { action: 'mode'; mode: MeetRoomVoice['mode'] }
  | { action: 'remove' }
  | { action: 'consent'; sessionId: string; allowed: boolean };

const roomVoicePath = (meetingId: string) =>
  `${roomMiraPath(meetingId)}?settings=room-voice`;

export function getMeetRoomVoice(meetingId: string) {
  return getInternalApiClient().json<{
    voice: MeetRoomVoice | null;
    consented: boolean;
    hasSourceSlot: boolean;
    sourceUserId?: string;
    sourceCapacityReached: boolean;
    canManage: boolean;
  }>(roomVoicePath(meetingId), { cache: 'no-store' });
}

export function controlMeetRoomVoice(
  meetingId: string,
  input: MeetRoomVoiceControl
) {
  return getInternalApiClient().json<{ voice: MeetRoomVoice | null }>(
    roomVoicePath(meetingId),
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    }
  );
}

function postRoomMira(meetingId: string, body: unknown) {
  return getInternalApiClient().json<RoomMiraConsent>(roomMiraPath(meetingId), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

export function readRoomMiraConsent(meetingId: string) {
  return getInternalApiClient().json<RoomMiraConsent>(roomMiraPath(meetingId), {
    cache: 'no-store',
  });
}

export function setRoomMiraChoice(
  meetingId: string,
  input: RoomMiraChoiceInput
) {
  return postRoomMira(meetingId, { action: 'choice', ...input });
}

export function confirmMeetMiraAccount(
  meetingId: string,
  expectedActorId: string,
  locale: string
) {
  return postRoomMira(meetingId, {
    action: 'confirm_account',
    expectedActorId,
    locale,
  });
}

export function withdrawMeetMiraAccount(
  meetingId: string,
  expectedActorId: string,
  locale: string
) {
  return postRoomMira(meetingId, {
    action: 'withdraw_account',
    expectedActorId,
    locale,
  });
}

const miraAccountPath = '/api/meet-mira/account';

export interface MeetMiraAccountConfirmation {
  accountId: string;
  confirmed: boolean;
  /** Whether this account can confirm outside a call. */
  confirmable?: boolean;
}

export function readMeetMiraAccountConfirmation(signal?: AbortSignal) {
  return getInternalApiClient().json<MeetMiraAccountConfirmation>(
    miraAccountPath,
    { cache: 'no-store', signal }
  );
}

/**
 * Records the account confirmation after the person accepts the account
 * statement in the Mira confirmation dialog.
 */
export function confirmMeetMiraAccountFromSettings(
  expectedActorId: string,
  locale: string
) {
  return getInternalApiClient().json<{ ok: true }>(miraAccountPath, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'confirm', expectedActorId, locale }),
  });
}

export function withdrawMeetMiraAccountFromSettings(expectedActorId: string) {
  return getInternalApiClient().json<{ ok: true }>(miraAccountPath, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ expectedActorId }),
  });
}

/**
 * Turns room Mira on for the meeting as the host or a co-host, confirming the
 * audience is 18 or older. A later call with more capabilities is a new
 * acceptance that asks everyone to confirm again. `expectedRevision` is the
 * acceptance revision the caller saw (null while Mira was off); when another
 * host changed it first the call fails with `MIRA_ROOM_ALREADY_UPDATED`.
 */
export function acceptRoomMira(
  meetingId: string,
  capabilities: Array<'chat' | 'captions' | 'notes'>,
  expectedActorId?: string,
  expectedRevision?: number | null
) {
  return postRoomMira(meetingId, {
    action: 'accept',
    capabilities,
    audienceAdultConfirmed: true,
    expectedActorId,
    ...(expectedRevision !== undefined ? { expectedRevision } : {}),
  });
}

export function turnOffRoomMira(meetingId: string) {
  return postRoomMira(meetingId, { action: 'end' });
}

/**
 * Asks the workspace owner, outside the meeting, to accept the current Mira
 * terms. The server sends at most one notice per workspace and meeting.
 */
export function requestRoomMiraFix(
  meetingId: string,
  blocker: 'workspace_terms'
) {
  return getInternalApiClient().json<{ ok: true }>(roomMiraPath(meetingId), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'request_fix', blocker }),
  });
}

/** Any participant may report that someone under 18 is present. */
export function reportRoomMiraMinor(meetingId: string) {
  return postRoomMira(meetingId, { action: 'report_minor' });
}
