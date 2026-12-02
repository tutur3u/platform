import { describe, expect, it } from 'vitest';
import {
  admitOrHold,
  createMeetRoomSnapshot,
  meetRealtimeTokenPayloadSchema,
} from './index';
import { MEET_CLASS_COHOST_SCOPE } from './room-admins';
import { MIRA_ROOM_NOTICE_VERSION } from './room-mira-acceptance';
import { applyRoomMiraVoice } from './room-mira-voice';
import type { RoomServiceState } from './room-service';

/**
 * Mid-call Mira voice lifecycle: a host or co-host adds Mira, pauses and
 * resumes her for the whole room, and removes her, with the same authority
 * as the room's Mira language (canAcceptMiraRoom).
 */
const meetingId = '6e5217de-9bb3-4e20-8d99-526ad3e7e34f';
const sessionId = '6e5217de-9bb3-4e20-8d99-526ad3e7e34a';
const host = meetRealtimeTokenPayloadSchema.parse({
  exp: 2_000_000_000,
  limits: {},
  roomId: 'room',
  mode: 'call',
  role: 'host',
  userId: '1b5c036d-d38d-4c12-b8e8-2e0b2b4a2691',
  meetingId,
  wsId: '0f1a64f7-780f-4d30-9d72-5530f204e95c',
  scopes: ['meet:server'],
});
const speaker = {
  ...host,
  role: 'speaker' as const,
  userId: '2b5c036d-d38d-4c12-b8e8-2e0b2b4a2691',
};
const cohostA = {
  ...speaker,
  userId: '3b5c036d-d38d-4c12-b8e8-2e0b2b4a2691',
  scopes: ['meet:server', MEET_CLASS_COHOST_SCOPE],
};
const cohostB = {
  ...cohostA,
  userId: '4b5c036d-d38d-4c12-b8e8-2e0b2b4a2691',
};
const worker = { ...host, scopes: ['meet:server', 'meet:live-server'] };
const people = [host, speaker, cohostA, cohostB];

function room() {
  const joined = new Date().toISOString();
  let state: RoomServiceState = createMeetRoomSnapshot();
  for (const person of people) state = admitOrHold(state, person, joined).state;
  state = {
    ...state,
    tracks: {
      mic: {
        userId: speaker.userId,
        trackName: 'speaker-audio',
        sessionId: 'mic-session',
        kind: 'audio',
      },
    },
    miraRoom: {
      acceptance: {
        revision: 1,
        noticeVersion: MIRA_ROOM_NOTICE_VERSION,
        capabilities: ['chat'],
        acceptedAt: 1,
        acceptorName: 'Host',
        acceptorAccountId: host.userId,
      },
      lastRevision: 1,
      choices: Object.fromEntries(
        people.map((person) => [
          person.userId,
          {
            accountId: person.userId,
            meetingId,
            version: MIRA_ROOM_NOTICE_VERSION,
            choice: 'on' as const,
            revision: 1,
            acceptanceRevision: 1,
            recordedAt: 1,
          },
        ])
      ),
    },
  };
  const connected = new Set(people.map(({ userId }) => userId));
  const run = (actor: typeof host, command: Record<string, unknown>) => {
    const result = applyRoomMiraVoice(
      state,
      actor,
      { scope: 'meeting-voice', ...command },
      true,
      connected,
      10
    );
    if (!result) throw new Error('Expected a voice command');
    state = result.state;
    return result;
  };
  return {
    run,
    get state() {
      return state;
    },
    set state(next: RoomServiceState) {
      state = next;
    },
    sources: () =>
      (
        run(worker, { action: 'sync', sessionId }).body as {
          sources: Array<{ sessionId: string }>;
        }
      ).sources.map((source) => source.sessionId),
  };
}

const pause = (muted: boolean) => ({ action: 'mute', sessionId, muted });

describe('mid-call Mira voice controls', () => {
  it('lets a co-host add, pause, resume and remove Mira for the whole room', () => {
    const call = room();
    const added = call.run(cohostA, {
      action: 'invite',
      sessionId,
      mode: 'addressed',
    });
    expect(added.status).toBeUndefined();
    expect(call.state.miraVoice?.ownerId).toBe(cohostA.userId);

    const paused = call.run(cohostA, pause(true));
    // Every participant receives the paused state, not only the co-host.
    expect(paused.messages).toEqual([
      { type: 'mira.voice', voice: expect.objectContaining({ muted: true }) },
    ]);
    expect(call.state.miraVoice?.muted).toBe(true);

    const resumed = call.run(cohostA, pause(false));
    expect(resumed.messages).toEqual([
      { type: 'mira.voice', voice: expect.objectContaining({ muted: false }) },
    ]);
    expect(call.state.miraVoice?.muted).toBe(false);

    const removed = call.run(cohostA, { action: 'remove', sessionId });
    expect(removed.messages).toEqual([{ type: 'mira.voice', voice: null }]);
    expect(call.state.miraVoice).toBeUndefined();
  });

  it('refuses pause and remove from people without Mira authority', () => {
    const call = room();
    call.run(host, { action: 'invite', sessionId, mode: 'addressed' });
    for (const command of [pause(true), { action: 'remove', sessionId }]) {
      const refused = call.run(speaker, command);
      expect(refused.status).toBe(403);
      expect(refused.messages).toBeUndefined();
    }
    expect(call.state.miraVoice).toMatchObject({ id: sessionId, muted: false });
  });

  it('refuses a co-host who has left the room and every control once the room ends', () => {
    const call = room();
    call.run(host, { action: 'invite', sessionId, mode: 'addressed' });
    const { [cohostA.userId]: _left, ...presence } = call.state.presence;
    call.state = { ...call.state, presence };
    expect(call.run(cohostA, pause(true)).status).toBe(403);
    expect(call.run(cohostB, pause(true)).status).toBeUndefined();

    call.state = { ...call.state, ended: true };
    expect(call.run(host, pause(false)).status).toBe(403);
    expect(call.run(host, { action: 'remove', sessionId }).status).toBe(403);
    expect(call.state.miraVoice?.muted).toBe(true);
  });

  it('settles two co-hosts pausing at once on one paused state', () => {
    const call = room();
    call.run(host, { action: 'invite', sessionId, mode: 'addressed' });
    // Both saw Mira live and both asked to pause; the command is absolute, so
    // the second does not flip her back on.
    const first = call.run(cohostA, pause(true));
    const second = call.run(cohostB, pause(true));
    expect(first.status).toBeUndefined();
    expect(second.status).toBeUndefined();
    expect(call.state.miraVoice?.muted).toBe(true);
    // A pause aimed at an earlier Mira session is refused, not applied.
    call.run(host, { action: 'remove', sessionId });
    const next = '6e5217de-9bb3-4e20-8d99-526ad3e7e34b';
    call.run(host, { action: 'invite', sessionId: next, mode: 'addressed' });
    expect(call.run(cohostA, pause(true)).status).toBe(409);
    expect(call.state.miraVoice).toMatchObject({ id: next, muted: false });
  });

  it('drops an in-flight reply that lands after the pause', () => {
    const call = room();
    call.run(host, { action: 'invite', sessionId, mode: 'addressed' });
    call.run(worker, {
      action: 'activity',
      sessionId,
      speaking: true,
      phase: 'speaking',
      inputLevel: 40,
    });
    const paused = call.run(host, pause(true));
    expect(paused.body).toMatchObject({
      voice: {
        muted: true,
        speaking: false,
        phase: 'listening',
        inputLevel: 0,
      },
    });
    const late = call.run(worker, {
      action: 'activity',
      sessionId,
      speaking: true,
      phase: 'speaking',
      caption: 'Late reply text',
    });
    expect(late.messages).toBeUndefined();
    expect(call.state.miraVoice).toMatchObject({
      speaking: false,
      phase: 'listening',
    });
  });

  it('resumes with earlier microphone consent and drops consent that expired', () => {
    const call = room();
    call.run(host, { action: 'invite', sessionId, mode: 'addressed' });
    call.run(speaker, { action: 'consent', sessionId, allowed: true });
    expect(call.sources()).toEqual(['mic-session']);
    call.run(host, pause(true));
    call.run(host, pause(false));
    // No new consent prompt: the speaker's Allow carries across the pause.
    expect(call.sources()).toEqual(['mic-session']);
    expect(call.run(speaker, { action: 'state' }).body).toMatchObject({
      consented: true,
    });

    call.run(host, pause(true));
    const choices = call.state.miraRoom?.choices ?? {};
    const choice = choices[speaker.userId];
    if (!choice) throw new Error('Expected a room choice');
    choices[speaker.userId] = { ...choice, revision: 2 };
    call.run(host, pause(false));
    expect(call.sources()).toEqual([]);
    expect(call.run(speaker, { action: 'state' }).body).toMatchObject({
      consented: false,
    });
  });
});

describe('Mira voice end reasons', () => {
  const invite = (call: ReturnType<typeof room>) =>
    call.run(host, { action: 'invite', sessionId, mode: 'addressed' });

  it('tells every participant when the reopen limit ended Mira', () => {
    const call = room();
    invite(call);
    const ended = call.run(worker, {
      action: 'end',
      sessionId,
      reason: 'reopen-limit',
    });
    expect(ended.messages?.[0]).toEqual({
      type: 'mira.voice',
      voice: null,
      endReason: 'reopen-limit',
    });
    expect(call.state.miraVoice).toBeUndefined();
  });

  it('ends without a reason when the session gives none', () => {
    const call = room();
    invite(call);
    const ended = call.run(worker, { action: 'end', sessionId });
    expect(ended.messages?.[0]).toEqual({ type: 'mira.voice', voice: null });
    // A host removing Mira is not a limit and carries no reason either.
    invite(call);
    expect(
      call.run(host, { action: 'remove', sessionId }).messages?.[0]
    ).toEqual({ type: 'mira.voice', voice: null });
  });

  it('rejects an unknown end reason and keeps Mira in the room', () => {
    const call = room();
    invite(call);
    expect(() =>
      call.run(worker, { action: 'end', sessionId, reason: 'host-left' })
    ).toThrow('Expected a voice command');
    expect(call.state.miraVoice?.id).toBe(sessionId);
  });
});
