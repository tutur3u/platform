import { beforeEach, describe, expect, it } from 'vitest';
import { admitOrHold, createMeetRoomSnapshot } from './index';
import {
  applyMiraRoomConsent,
  guardMeetTranscriptAllow,
  MIRA_ROOM_NOTICE_VERSION,
} from './room-mira-consent';
import {
  endMira,
  miraChoice,
  miraToken,
  withConfirm,
} from './room-mira.fixtures';
import { admittedMeetAccounts } from './room-presence-accounts';
import type { RoomServiceState } from './room-service';
import {
  applyMeetTranscriptConsent,
  MEET_TRANSCRIPT_NOTICE_VERSION,
  type MeetTranscriptConsentView,
} from './room-transcript-consent';

/**
 * A transcript starts paused: the others are asked only once the session
 * shows. These run the room's own reducers in the account flow, where turning
 * Mira on records no transcript Allow, and check that nothing is granted until
 * every admitted account allows.
 */
const host = '00000000-0000-4000-8000-0000000000a1';
const bob = '00000000-0000-4000-8000-0000000000b2';
const carol = '00000000-0000-4000-8000-0000000000c3';
const sessionId = '00000000-0000-4000-8000-0000000000f6';
const secondSessionId = '00000000-0000-4000-8000-0000000000f7';

let room: RoomServiceState;

/** One serialized authority, in the meet-realtime wrapper order. */
function act(id: string, input: unknown) {
  const token = miraToken(id, id === host ? 'host' : 'speaker');
  const run = (state: RoomServiceState, command: unknown) =>
    applyMiraRoomConsent(state, token, command) ??
    guardMeetTranscriptAllow(state, token, command) ??
    applyMeetTranscriptConsent(
      state,
      token,
      command,
      1000,
      new Set(admittedMeetAccounts(state))
    )!;
  const result = withConfirm(run(room, input), run);
  room = result.state;
  return result;
}
const admit = (id: string) => {
  room = admitOrHold(
    room,
    miraToken(id, id === host ? 'host' : 'speaker'),
    '2026-11-24T00:00:00Z'
  ).state;
};
const acceptRoomMira = () =>
  act(host, {
    action: 'mira.room.accept',
    revision: (room.miraRoom?.lastRevision ?? 0) + 1,
    capabilities: ['chat'],
    noticeVersion: MIRA_ROOM_NOTICE_VERSION,
    audienceAdultConfirmed: true,
    accountConfirmationRequired: true,
  });
const mira = (id: string, choice: 'on' | 'off') =>
  act(id, { ...miraChoice(room, choice), accountConfirmed: true });
const transcript = (id: string, choice: 'allow' | 'decline') =>
  act(id, {
    action: 'transcript.consent.choice',
    choice,
    version: MEET_TRANSCRIPT_NOTICE_VERSION,
    sessionId: room.transcriptConsent?.active?.sessionId ?? null,
  });
const start = () =>
  act(host, { action: 'transcript.session', sessionId, active: true });
const read = () =>
  act(host, {
    action: 'transcript.consent.read',
    accounts: [host],
    sessionId,
  }).body as MeetTranscriptConsentView & { sourcesAllowed: boolean };

/** Nothing may be captured, uploaded or transcribed in this state. */
function expectPaused(counts: { pending: number; declined?: number }) {
  const view = read();
  expect(view.active).toBe(true);
  expect(view.captureGrant).toBeUndefined();
  expect(view.sourcesAllowed).toBe(false);
  expect(view.fence).toMatchObject({
    ready: false,
    declined: 0,
    ...counts,
  });
}
function expectCapturing(participants: string[]) {
  const view = read();
  expect(view.fence.ready).toBe(true);
  expect(view.sourcesAllowed).toBe(true);
  expect(view.captureGrant?.participantIds.sort()).toEqual(participants);
}

beforeEach(() => {
  room = createMeetRoomSnapshot();
  admit(host);
  admit(bob);
  acceptRoomMira();
  mira(host, 'on');
  mira(bob, 'on');
});

describe('starting a transcript before everyone allows it', () => {
  it('records a paused session for the starter and captures only after every Allow', () => {
    expect(room.transcriptConsent?.choices[bob]).toBeUndefined();
    transcript(host, 'allow');
    expect(start().status).toBeUndefined();
    expectPaused({ pending: 1 });
    // The session now shows to the others, which is what asks them.
    expect(act(bob, { action: 'transcript.consent.read' }).body).toMatchObject({
      active: true,
      choice: null,
    });
    transcript(bob, 'allow');
    expectCapturing([host, bob]);
  });

  it('records a paused session while a departed device’s audio is open', () => {
    transcript(host, 'allow');
    const track = {
      userId: carol,
      sessionId: 'departed',
      trackName: 'microphone',
      kind: 'audio' as const,
    };
    room = { ...room, tracks: { departed: track as never } };
    expect(start().status).toBeUndefined();
    transcript(bob, 'allow');
    expectPaused({ pending: 0 });
    room = { ...room, tracks: {} };
    expectCapturing([host, bob]);
  });

  it('refuses a starter who has not allowed it, whoever else has', () => {
    transcript(bob, 'allow');
    expect(start()).toMatchObject({
      status: 409,
      body: { code: 'MEET_TRANSCRIPT_CONSENT_REQUIRED' },
    });
    expect(room.transcriptConsent?.active).toBeUndefined();
  });

  it('keeps a pre-start decline in force across Start and stays paused', () => {
    transcript(host, 'allow');
    transcript(bob, 'decline');
    expect(start().status).toBeUndefined();
    expect(room.transcriptConsent?.choices[bob]?.closedAt).toBeUndefined();
    expectPaused({ pending: 1, declined: 1 });
  });

  it('keeps a decline in force across Stop and a restart until the person changes it', () => {
    transcript(host, 'allow');
    start();
    transcript(bob, 'decline');
    expectPaused({ pending: 1, declined: 1 });
    act(host, { action: 'transcript.session', sessionId, active: false });
    expect(room.transcriptConsent?.choices[bob]).toMatchObject({
      choice: 'decline',
    });
    expect(room.transcriptConsent?.choices[bob]?.closedAt).toBeUndefined();
    transcript(host, 'allow');
    expect(
      act(host, {
        action: 'transcript.session',
        sessionId: secondSessionId,
        active: true,
      }).status
    ).toBeUndefined();
    expectPaused({ pending: 1, declined: 1 });
    expect(act(bob, { action: 'transcript.consent.read' }).body).toMatchObject({
      choice: 'decline',
    });
  });

  it('pauses again when someone joins mid-session', () => {
    transcript(host, 'allow');
    start();
    transcript(bob, 'allow');
    admit(carol);
    expectPaused({ pending: 1 });
    mira(carol, 'on');
    expectPaused({ pending: 1 });
    transcript(carol, 'allow');
    expectCapturing([host, bob, carol]);
  });

  it('pauses when someone revokes their Allow', () => {
    transcript(host, 'allow');
    start();
    transcript(bob, 'allow');
    const before = read().captureRevision ?? 0;
    transcript(bob, 'decline');
    expectPaused({ pending: 1, declined: 1 });
    expect(read().captureRevision).toBeGreaterThan(before);
  });

  it('stays paused after Mira is toggled off and on until the Allow is given again', () => {
    transcript(host, 'allow');
    start();
    transcript(bob, 'allow');
    mira(bob, 'off');
    expectPaused({ pending: 1, declined: 1 });
    mira(bob, 'on');
    expectPaused({ pending: 1, declined: 1 });
    transcript(bob, 'allow');
    expectCapturing([host, bob]);
  });

  it('pauses for everyone when room Mira ends and is accepted again', () => {
    transcript(host, 'allow');
    start();
    transcript(bob, 'allow');
    room = endMira(room, host, 'turned_off').state;
    expect(read().captureGrant).toBeUndefined();
    acceptRoomMira();
    mira(host, 'on');
    mira(bob, 'on');
    expect(read().captureGrant).toBeUndefined();
    expect(read().fence.ready).toBe(false);
  });
});

it('never records an earlier stopped session again after a later one stops', () => {
  transcript(host, 'allow');
  start();
  act(host, { action: 'transcript.session', sessionId, active: false });
  transcript(host, 'allow');
  act(host, {
    action: 'transcript.session',
    sessionId: secondSessionId,
    active: true,
  });
  act(host, {
    action: 'transcript.session',
    sessionId: secondSessionId,
    active: false,
  });
  transcript(host, 'allow');
  expect(start().status).toBe(409);
  expect(room.transcriptConsent?.active).toBeUndefined();
});

it('closes every capture consent on Stop and asks again on restart', () => {
  transcript(host, 'allow');
  start();
  transcript(bob, 'allow');
  expectCapturing([host, bob]);
  const stopped = act(host, {
    action: 'transcript.session',
    sessionId,
    active: false,
  });
  expect(stopped.body).toMatchObject({ active: false, choice: null });
  expect(room.transcriptConsent?.choices[bob]?.closedAt).toBe(1000);
  expect(read()).toMatchObject({ sessionActive: false, sourcesAllowed: false });
  expect(act(bob, { action: 'transcript.consent.read' }).body).toMatchObject({
    active: false,
    choice: null,
  });
  expect(
    act(host, {
      action: 'transcript.consent.read',
      notes: true,
      accounts: [bob],
    }).body
  ).toMatchObject({ sourcesAllowed: true });

  const restart = {
    action: 'transcript.session',
    sessionId: secondSessionId,
    active: true,
  };
  expect(act(host, restart).status).toBe(409);
  transcript(host, 'allow');
  expect(act(host, restart).status).toBeUndefined();
  expect(act(bob, { action: 'transcript.consent.read' }).body).toMatchObject({
    active: true,
    choice: null,
    fence: { ready: false, pending: 1 },
  });
  expect(
    act(bob, {
      action: 'transcript.consent.choice',
      choice: 'allow',
      version: MEET_TRANSCRIPT_NOTICE_VERSION,
      sessionId,
    }).status
  ).toBe(409);
  transcript(bob, 'allow');
  expect(act(bob, { action: 'transcript.consent.read' }).body).toMatchObject({
    choice: 'allow',
    fence: { ready: true },
  });
});
