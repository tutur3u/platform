import { describe, expect, it } from 'vitest';
import {
  admitOrHold,
  createMeetRoomSnapshot,
  meetRealtimeTokenPayloadSchema,
} from './index';
import { expireRoomBudget } from './room-budget';
import { endMeetRoom } from './room-ending';
import { applyRoomRestore } from './room-lifecycle';
import { MIRA_ROOM_NOTICE_VERSION } from './room-mira-acceptance';
import type { RoomServiceState } from './room-service';
import {
  applyMeetTranscriptConsent,
  MEET_TRANSCRIPT_NOTICE_VERSION,
} from './room-transcript-consent';

const host = '00000000-0000-4000-8000-0000000000a1';
const guest = '00000000-0000-4000-8000-0000000000b2';
const absent = '00000000-0000-4000-8000-0000000000e5';
const meetingId = '00000000-0000-4000-8000-000000000002';
const NOW = '2026-12-03T00:00:00.000Z';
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
  revision: 2,
});

const miraOn = (accountId: string) => ({
  choice: 'on' as const,
  version: MIRA_ROOM_NOTICE_VERSION,
  acceptanceRevision: 1,
  meetingId,
  accountId,
  recordedAt: 1,
  revision: 3,
});

/** Host and guest admitted; host, guest and a departed account all on. */
function live(): RoomServiceState {
  let state: RoomServiceState = createMeetRoomSnapshot();
  for (const id of [host, guest])
    state = admitOrHold(state, token(id), '2026-12-02T23:00:00Z').state;
  return {
    ...state,
    budget: {
      expiresAt: Date.parse(NOW),
      accountedAt: Date.parse(NOW) - 1000,
      participantMilliseconds: 0,
      maxPublishers: 8,
      maxViewers: 8,
    },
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
    },
  };
}

const notes = (state: RoomServiceState, accounts: string[], as = host) =>
  applyMeetTranscriptConsent(
    state,
    token(as),
    { action: 'transcript.consent.read', accounts, notes: true },
    Date.parse(NOW)
  )!;

const allowed = (state: RoomServiceState, accounts: string[]) =>
  (notes(state, accounts).body as { sourcesAllowed?: boolean }).sourcesAllowed;

describe('ended-meeting notes consent snapshot', () => {
  it('lets final notes read every source the snapshot holds once the room ends', () => {
    const ended = endMeetRoom(live(), NOW) as RoomServiceState;
    expect(ended.miraRoom).toBeUndefined();
    expect(ended.miraNotesConsent).toEqual({
      endedAt: Date.parse(NOW),
      acceptanceRevision: 1,
      sources: Object.fromEntries(
        [host, guest, absent].map((id) => [
          id,
          { meetingId, miraRevision: 3, transcriptRevision: 2 },
        ])
      ),
    });
    expect(allowed(ended, [guest, absent])).toBe(true);
  });

  it('refuses an ended-room notes read that names no source', () => {
    const ended = endMeetRoom(live(), NOW) as RoomServiceState;
    expect(allowed(ended, [])).toBe(false);
  });

  it('records the snapshot when the room time runs out too', () => {
    const expired = expireRoomBudget(live(), Date.parse(NOW))!
      .state as RoomServiceState;
    expect(expired.ended).toBe(true);
    expect(allowed(expired, [guest, absent])).toBe(true);
  });

  it('keeps the first snapshot when an ended room is ended again', () => {
    const ended = endMeetRoom(live(), NOW);
    const again = endMeetRoom(ended, '2026-12-04T00:00:00.000Z');
    expect(again.miraNotesConsent).toEqual(ended.miraNotesConsent);
  });

  it('refuses notes when the room ended without a snapshot', () => {
    const state = live();
    state.miraRoom!.acceptance = null;
    const ended = endMeetRoom(state, NOW) as RoomServiceState;
    expect(ended.miraNotesConsent).toBeUndefined();
    expect(allowed(ended, [guest])).toBe(false);
    expect(allowed(ended, [])).toBe(false);
    const { miraNotesConsent: _snapshot, ...stored } = endMeetRoom(
      live(),
      NOW
    ) as RoomServiceState;
    expect(allowed(stored as RoomServiceState, [])).toBe(false);
  });

  it('leaves out a participant who turned Mira off or opted out before the end', () => {
    const state = live();
    state.miraRoom!.choices[guest] = { ...miraOn(guest), choice: 'off' };
    state.miraRoom!.pending = {
      [absent]: { requestedAt: 1, meetingId, acceptanceRevision: 1 },
    };
    const ended = endMeetRoom(state, NOW) as RoomServiceState;
    expect(Object.keys(ended.miraNotesConsent!.sources)).toEqual([host]);
    expect(allowed(ended, [host])).toBe(true);
    expect(allowed(ended, [host, guest])).toBe(false);
    expect(allowed(ended, [absent])).toBe(false);
  });

  it('answers only the meeting host after the end', () => {
    const ended = endMeetRoom(live(), NOW) as RoomServiceState;
    expect(notes(ended, [guest], guest).status).toBe(403);
  });

  it('drops the snapshot when the host restores the meeting', () => {
    const ended = endMeetRoom(live(), NOW) as RoomServiceState;
    const restored = applyRoomRestore(
      { ...ended, budget: { ...ended.budget!, expiresAt: undefined } },
      token(host),
      {
        action: 'room.restore',
        expectedVersion: ended.lifecycle?.version ?? 0,
      },
      Date.parse(NOW)
    )!;
    expect(restored.status).toBeUndefined();
    expect(restored.state.miraNotesConsent).toBeUndefined();
  });
});
