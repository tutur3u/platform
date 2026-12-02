import { describe, expect, it } from 'vitest';
import {
  admitOrHold,
  createMeetRoomSnapshot,
  meetRealtimeTokenPayloadSchema,
} from './index';
import { MIRA_ROOM_NOTICE_VERSION } from './room-mira-acceptance';
import type { RoomServiceState } from './room-service';
import {
  applyMeetTranscriptConsent,
  isCurrentTranscriptAllow,
  meetTranscriptFence,
  MEET_TRANSCRIPT_NOTICE_VERSION,
} from './room-transcript-consent';

const host = '00000000-0000-4000-8000-0000000000a1';
const guest = '00000000-0000-4000-8000-0000000000b2';
const absent = '00000000-0000-4000-8000-0000000000e5';
const meetingId = '00000000-0000-4000-8000-000000000002';
const sessionId = '00000000-0000-4000-8000-0000000000c3';
const token = (id: string) =>
  meetRealtimeTokenPayloadSchema.parse({
    exp: 2000000000,
    limits: {},
    meetingId,
    mode: 'call',
    role: id === host ? 'host' : 'speaker',
    roomId: 'room',
    scopes: ['meet:server'],
    userId: id,
    accountId: id,
    wsId: '00000000-0000-4000-8000-000000000003',
  });

const transcriptAllow = (accountId: string) => ({
  choice: 'allow' as const,
  version: MEET_TRANSCRIPT_NOTICE_VERSION,
  meetingId,
  accountId,
  recordedAt: 1,
  revision: 1,
});

const miraOn = (accountId: string, version = MIRA_ROOM_NOTICE_VERSION) => ({
  choice: 'on' as const,
  version,
  acceptanceRevision: 1,
  meetingId,
  accountId,
  recordedAt: 1,
  revision: 1,
});

/** Host and guest admitted, both with a transcript Allow and Mira on. */
function consenting(): RoomServiceState {
  let state: RoomServiceState = createMeetRoomSnapshot();
  for (const id of [host, guest])
    state = admitOrHold(state, token(id), '2026-11-23T00:00:00Z').state;
  return {
    ...state,
    miraRoom: {
      acceptance: {
        revision: 1,
        acceptorAccountId: host,
        acceptorName: 'Host',
        capabilities: ['chat', 'captions', 'notes'],
        noticeVersion: MIRA_ROOM_NOTICE_VERSION,
        acceptedAt: 1,
      },
      lastRevision: 1,
      choices: {
        [host]: miraOn(host),
        [guest]: miraOn(guest),
        [absent]: miraOn(absent),
      },
    },
    transcriptConsent: {
      choices: {
        [host]: transcriptAllow(host),
        [guest]: transcriptAllow(guest),
        [absent]: transcriptAllow(absent),
      },
      active: { accountId: host, sessionId, since: 1 },
    },
  };
}

const read = (state: RoomServiceState, input: object) =>
  applyMeetTranscriptConsent(
    state,
    token(host),
    { action: 'transcript.consent.read', ...input },
    1000
  )!.body as { sourcesAllowed?: boolean; fence?: { ready: boolean } };

describe('room-mix transcript dispatch applies the room Mira choice', () => {
  it('admits room audio while every participant holds a current on', () => {
    const state = consenting();
    expect(meetTranscriptFence(state, meetingId).ready).toBe(true);
    expect(read(state, { accounts: [guest], sessionId }).sourcesAllowed).toBe(
      true
    );
  });

  it('pauses room audio when a choice predates the current room notice', () => {
    const state = consenting();
    state.miraRoom!.choices[guest] = miraOn(guest, '2026-11-24-room-v2');
    expect(isCurrentTranscriptAllow(state, meetingId, guest)).toBe(false);
    expect(meetTranscriptFence(state, meetingId).ready).toBe(false);
    expect(read(state, { accounts: [guest], sessionId }).sourcesAllowed).toBe(
      false
    );
  });

  it('pauses room audio once the room acceptance ends', () => {
    const state = consenting();
    state.miraRoom!.acceptance = null;
    expect(meetTranscriptFence(state, meetingId).ready).toBe(false);
  });

  it('pauses room audio while an opt-out is pending', () => {
    const state = consenting();
    state.miraRoom!.pending = {
      [guest]: { requestedAt: 1, meetingId, acceptanceRevision: 1 },
    };
    expect(isCurrentTranscriptAllow(state, meetingId, guest)).toBe(false);
    expect(meetTranscriptFence(state, meetingId).ready).toBe(false);
  });
});

describe('transcript-derived notes sources', () => {
  it('admits every attributed source with a current on, present or not', () => {
    expect(
      read(consenting(), { accounts: [guest, absent], notes: true })
        .sourcesAllowed
    ).toBe(true);
  });

  it('refuses a source whose choice is not current under the room notice', () => {
    const state = consenting();
    state.miraRoom!.choices[absent] = miraOn(absent, '2026-11-24-room-v2');
    expect(
      read(state, { accounts: [guest, absent], notes: true }).sourcesAllowed
    ).toBe(false);
  });

  it('refuses a notes read that names no source, even with a current acceptance', () => {
    expect(
      read(consenting(), { accounts: [], notes: true }).sourcesAllowed
    ).toBe(false);
  });

  it('refuses notes without a current acceptance, even with no attributed source', () => {
    const state = consenting();
    state.miraRoom!.acceptance = null;
    expect(read(state, { accounts: [], notes: true }).sourcesAllowed).toBe(
      false
    );
  });
});
