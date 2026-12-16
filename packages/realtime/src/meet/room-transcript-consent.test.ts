import fc from 'fast-check';
import { describe, expect, it, vi } from 'vitest';
import { MEET_ASSISTANT_USER_ID } from './assistant-mentions';
import {
  deferBudgetCleanup,
  MEET_MEDIA_CLEANUP_MAX_ATTEMPTS,
} from './room-budget';
import { closeBudgetPublications } from './room-provider-cleanup';
import { releaseParticipant } from './room';
import {
  admitOrHold,
  createMeetRoomSnapshot,
  meetRealtimeTokenPayloadSchema,
} from './index';
import { MIRA_ROOM_NOTICE_VERSION } from './room-mira-acceptance';
import type { RoomServiceState } from './room-service';
import {
  applyMeetTranscriptConsent,
  meetTranscriptFence,
  MEET_TRANSCRIPT_NOTICE_VERSION as version,
} from './room-transcript-consent';

const host = '00000000-0000-4000-8000-0000000000a1';
const guest = '00000000-0000-4000-8000-0000000000b2';
const meetingId = '00000000-0000-4000-8000-000000000002';
const sessionId = '00000000-0000-4000-8000-0000000000c3';
const token = (id: string, scopes = ['meet:server']) =>
  meetRealtimeTokenPayloadSchema.parse({
    exp: 2000000000,
    limits: {},
    meetingId,
    mode: 'call',
    role: id === host ? 'host' : 'speaker',
    roomId: 'room',
    scopes,
    userId: id,
    accountId: id,
    wsId: '00000000-0000-4000-8000-000000000003',
  });
const admit = (state: RoomServiceState, id: string) =>
  admitOrHold(state, token(id), '2026-11-23T00:00:00Z').state;
const run = (
  state: RoomServiceState,
  id: string,
  input: object,
  connected?: ReadonlySet<string>
) => applyMeetTranscriptConsent(state, token(id), input, 1000, connected)!;
/** Room Mira accepted with this account on, as a transcript Allow needs. */
const miraOn = (state: RoomServiceState, id: string): RoomServiceState => ({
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
      ...state.miraRoom?.choices,
      [id]: {
        choice: 'on',
        version: MIRA_ROOM_NOTICE_VERSION,
        acceptanceRevision: 1,
        meetingId,
        accountId: id,
        recordedAt: 1,
        revision: 1,
      },
    },
  },
});
const choose = (
  state: RoomServiceState,
  id: string,
  choice: 'allow' | 'decline'
) =>
  run(choice === 'allow' ? miraOn(state, id) : state, id, {
    action: 'transcript.consent.choice',
    choice,
    version,
    sessionId: state.transcriptConsent?.active?.sessionId,
  });

describe('meeting transcript all-participant fence', () => {
  it('waits for every admitted account, guests included', () => {
    let state: RoomServiceState = admit(createMeetRoomSnapshot(), host);
    expect(meetTranscriptFence(state, meetingId)).toEqual({
      ready: false,
      pending: 1,
      declined: 0,
      admitted: 1,
    });
    state = choose(state, host, 'allow').state;
    expect(meetTranscriptFence(state, meetingId).ready).toBe(true);
    state = admit(state, guest);
    expect(meetTranscriptFence(state, meetingId)).toEqual({
      ready: false,
      pending: 1,
      declined: 0,
      admitted: 2,
    });
    state = choose(state, guest, 'allow').state;
    expect(meetTranscriptFence(state, meetingId).ready).toBe(true);
  });

  it('excludes disconnected presence while still checking attributed audio', () => {
    const state = choose(
      admit(admit(createMeetRoomSnapshot(), host), guest),
      host,
      'allow'
    ).state;
    const result = applyMeetTranscriptConsent(
      state,
      token(host),
      { action: 'transcript.consent.read', accounts: [guest] },
      1000,
      new Set([host])
    );
    expect(result?.body).toMatchObject({
      fence: { ready: true, pending: 0, declined: 0, admitted: 1 },
      sourcesAllowed: false,
    });
  });

  it('counts consent choices from connected participants with no retained audio', () => {
    const participant = fc.record({
      connected: fc.boolean(),
      choice: fc.constantFrom('allow', 'decline', 'pending'),
    });
    fc.assert(
      fc.property(fc.array(participant, { maxLength: 6 }), (roster) => {
        let state = choose(
          admit(createMeetRoomSnapshot(), host),
          host,
          'allow'
        ).state;
        // A disconnected guest with no active track remains in stored presence.
        state = admit(state, guest);
        const connected = new Set([host]);
        for (const [index, person] of roster.entries()) {
          const id = `00000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`;
          state = admit(state, id);
          if (person.choice !== 'pending') {
            state = choose(state, id, person.choice).state;
          }
          if (person.connected) connected.add(id);
        }
        const connectedGuests = roster.filter(({ connected }) => connected);
        const pending = connectedGuests.filter(
          ({ choice }) => choice !== 'allow'
        );
        const declined = connectedGuests.filter(
          ({ choice }) => choice === 'decline'
        );

        expect(meetTranscriptFence(state, meetingId, connected)).toEqual({
          ready: pending.length === 0,
          pending: pending.length,
          declined: declined.length,
          admitted: 1 + connectedGuests.length,
        });
      }),
      { seed: 20261203, numRuns: 64 }
    );
  });

  it('refuses room capture until every live participant has agreed', () => {
    const state = choose(
      admit(admit(createMeetRoomSnapshot(), host), guest),
      host,
      'allow'
    ).state;
    const hostToken = { ...token(host), role: 'host' as const };
    const connected = new Set([host, guest]);
    const start = { action: 'transcript.session', sessionId, active: true };
    const runStart = (room: RoomServiceState) =>
      applyMeetTranscriptConsent(room, hostToken, start, 1000, connected);
    // The session is recorded for the starter, but grants nothing.
    for (const room of [state, choose(state, guest, 'decline').state]) {
      const body = runStart(room)?.body;
      expect(body).toMatchObject({ active: true, fence: { ready: false } });
      expect(body).not.toHaveProperty('captureGrant');
    }
    const open = runStart(state)!.state;
    const allowed = choose(open, guest, 'allow').state;
    expect(
      applyMeetTranscriptConsent(
        allowed,
        hostToken,
        { action: 'transcript.consent.read' },
        1000,
        connected
      )?.body
    ).toMatchObject({
      captureGrant: { participantIds: [host, guest] },
    });
  });

  it('holds room capture while a disconnected device still has an audio publication', () => {
    const state = choose(
      admit(admit(createMeetRoomSnapshot(), host), guest),
      host,
      'allow'
    ).state;
    const connected = new Set([host]);
    const retained = {
      ...state,
      tracks: { retained: { kind: 'audio', sessionId, userId: guest } },
    };
    expect(meetTranscriptFence(retained, meetingId, connected)).toMatchObject({
      ready: false,
      pending: 0,
      admitted: 1,
    });
    expect(
      meetTranscriptFence({ ...retained, tracks: {} }, meetingId, connected)
        .ready
    ).toBe(true);
  });

  it('keeps the transcript fence ready when Mira room voice publishes an assistant audio track', () => {
    const state = choose(
      admit(createMeetRoomSnapshot(), host),
      host,
      'allow'
    ).state;
    const connected = new Set([host]);
    const withMiraVoice = {
      ...state,
      tracks: {
        mira: {
          kind: 'audio' as const,
          sessionId: 'mira-sfu-session',
          trackName: 'mira-voice-1-audio',
          userId: MEET_ASSISTANT_USER_ID,
        },
      },
    };
    expect(
      meetTranscriptFence(withMiraVoice, meetingId, connected)
    ).toMatchObject({
      ready: true,
      pending: 0,
      declined: 0,
      admitted: 1,
    });
    const hostToken = { ...token(host), role: 'host' as const };
    const started = applyMeetTranscriptConsent(
      withMiraVoice,
      hostToken,
      { action: 'transcript.session', sessionId, active: true },
      1000,
      connected
    );
    expect(started?.body).toMatchObject({
      fence: { ready: true },
      captureGrant: { participantIds: [host] },
    });
  });

  it('keeps transcription live while only Mira playback is retiring', () => {
    const state = choose(
      admit(createMeetRoomSnapshot(), host),
      host,
      'allow'
    ).state;
    const retiring = {
      ...state,
      budget: {
        ...state.budget!,
        pendingPublications: [
          {
            kind: 'audio',
            sessionId,
            mid: '0',
            userId: MEET_ASSISTANT_USER_ID,
          },
        ],
        cleanupStopped: true,
      },
    };
    expect(
      meetTranscriptFence(retiring, meetingId, new Set([host]))
    ).toMatchObject({ ready: true, pending: 0, declined: 0 });
  });

  it('waits for provider confirmation after the room drops its audio publication', async () => {
    const state = choose(
      admit(admit(createMeetRoomSnapshot(), host), guest),
      host,
      'allow'
    ).state;
    const track = { kind: 'audio', mid: '0', sessionId, userId: guest };
    let removed = releaseParticipant(
      {
        ...state,
        tracks: { retained: track },
        budget: {
          expiresAt: 120_000,
          accountedAt: 1000,
          participantMilliseconds: 0,
          maxPublishers: 8,
          maxViewers: 96,
        },
      },
      guest,
      'room'
    ).state;
    const connected = new Set([host]);
    const ready = () =>
      meetTranscriptFence(removed, meetingId, connected).ready;
    expect(removed.tracks).toEqual({});
    expect(ready()).toBe(false);
    await expect(
      closeBudgetPublications(
        removed,
        vi.fn().mockRejectedValue(new Error('temporary'))
      )
    ).rejects.toThrow();
    expect(ready()).toBe(false);
    for (let attempt = 0; attempt < MEET_MEDIA_CLEANUP_MAX_ATTEMPTS; attempt++)
      removed = deferBudgetCleanup(removed, 1000);
    expect(meetTranscriptFence(removed, meetingId, connected)).toMatchObject({
      ready: false,
      blockedReason: 'retirement_timeout',
    });
    removed = await closeBudgetPublications(
      removed,
      vi.fn().mockResolvedValue({ tracks: [{ mid: '0' }] })
    );
    expect(ready()).toBe(true);
    expect(
      meetTranscriptFence(removed, meetingId, connected).blockedReason
    ).toBeUndefined();
  });

  it('pauses for everyone when one participant declines', () => {
    let state: RoomServiceState = admit(
      admit(createMeetRoomSnapshot(), host),
      guest
    );
    state = choose(state, host, 'allow').state;
    const declined = choose(state, guest, 'decline');
    expect(declined.body).toMatchObject({
      choice: 'decline',
      fence: { ready: false, pending: 1, declined: 1, admitted: 2 },
    });
    // Changing back records a new revision.
    const allowed = choose(declined.state, guest, 'allow').state;
    expect(allowed.transcriptConsent?.choices[guest]?.revision).toBe(2);
    expect(meetTranscriptFence(allowed, meetingId).ready).toBe(true);
  });

  it('ignores choices for another notice version or meeting', () => {
    let state: RoomServiceState = admit(createMeetRoomSnapshot(), host);
    state = choose(state, host, 'allow').state;
    const stale: RoomServiceState = {
      ...state,
      transcriptConsent: {
        choices: {
          [host]: {
            ...state.transcriptConsent!.choices[host]!,
            version: '2026-01-01-transcript-v0',
          },
        },
      },
    };
    expect(meetTranscriptFence(stale, meetingId).ready).toBe(false);
    expect(meetTranscriptFence(state, 'another-meeting').ready).toBe(false);
  });

  it('rejects a choice for a different notice version', () => {
    const state = admit(createMeetRoomSnapshot(), host);
    expect(
      applyMeetTranscriptConsent(state, token(host), {
        action: 'transcript.consent.choice',
        choice: 'allow',
        version: 'old',
      })
    ).toBeNull();
  });

  it('only accepts server-issued commands from admitted accounts', () => {
    const state = admit(createMeetRoomSnapshot(), host);
    expect(
      applyMeetTranscriptConsent(state, token(host, ['meet:join']), {
        action: 'transcript.consent.read',
      })
    ).toMatchObject({ status: 403 });
    expect(
      run(state, guest, { action: 'transcript.consent.read' })
    ).toMatchObject({ status: 403 });
    expect(
      run({ ...state, ended: true }, host, {
        action: 'transcript.consent.read',
      })
    ).toMatchObject({ status: 403 });
  });

  it('tracks the host session for the recording indicator', () => {
    const state = choose(
      choose(admit(admit(createMeetRoomSnapshot(), host), guest), host, 'allow')
        .state,
      guest,
      'allow'
    ).state;
    const started = run(
      state,
      host,
      { action: 'transcript.session', sessionId, active: true },
      new Set([host, guest])
    );
    expect(
      run(started.state, guest, { action: 'transcript.consent.read' })
    ).toMatchObject({ body: { active: true, activeSince: 1000 } });
    // Another account cannot clear the host's indicator.
    const other = run(started.state, guest, {
      action: 'transcript.session',
      sessionId,
      active: false,
    });
    expect(other.state.transcriptConsent?.active?.sessionId).toBe(sessionId);
    // The host can always end it, even after leaving the room.
    const left: RoomServiceState = { ...started.state, presence: {} };
    const ended = run(left, host, {
      action: 'transcript.session',
      sessionId,
      active: false,
    });
    expect(ended.state.transcriptConsent?.active).toBeUndefined();
  });

  it('requires the legacy session host and a sampled connection set', () => {
    const state = choose(
      choose(admit(admit(createMeetRoomSnapshot(), host), guest), host, 'allow')
        .state,
      guest,
      'allow'
    ).state;
    const start = { action: 'transcript.session', sessionId, active: true };
    expect(run(state, guest, start, new Set([host, guest])).status).toBe(403);
    expect(run(state, host, start).status).toBe(409);
    expect(run(state, host, start, new Set([host, guest])).state).toMatchObject(
      {
        transcriptConsent: { active: { sessionId, accountId: host } },
      }
    );
  });

  it('a fresh decline fences the room and advances the capture revision', () => {
    const allowed = choose(
      admit(admit(createMeetRoomSnapshot(), host), guest),
      host,
      'allow'
    ).state;
    const declined = choose(allowed, guest, 'decline');
    expect(declined.state.transcriptConsent?.captureRevision).toBeGreaterThan(
      allowed.transcriptConsent?.captureRevision ?? 0
    );
    expect(
      meetTranscriptFence(declined.state, meetingId, new Set([host, guest]))
    ).toMatchObject({ ready: false, declined: 1 });
  });

  it('reports an empty attributed source list as disallowed', () => {
    const state = choose(
      admit(createMeetRoomSnapshot(), host),
      host,
      'allow'
    ).state;
    expect(
      run(state, host, { action: 'transcript.consent.read', accounts: [] }).body
    ).toMatchObject({ fence: { ready: true }, sourcesAllowed: false });
  });

  it('refuses attributed sources while the room fence is not ready', () => {
    const state = choose(
      admit(admit(createMeetRoomSnapshot(), host), guest),
      host,
      'allow'
    ).state;
    expect(
      run(state, host, { action: 'transcript.consent.read', accounts: [host] })
        .body
    ).toMatchObject({ fence: { ready: false }, sourcesAllowed: false });
  });

  it('refuses to start the indicator for someone outside the room', () => {
    const state = admit(createMeetRoomSnapshot(), host);
    expect(
      run(state, guest, {
        action: 'transcript.session',
        sessionId,
        active: true,
      })
    ).toMatchObject({ status: 403 });
  });

  it('passes other commands through', () => {
    expect(
      applyMeetTranscriptConsent(createMeetRoomSnapshot(), token(host), {
        action: 'read',
      })
    ).toBeNull();
  });

  it('checks every attributed chunk source, even after they left', () => {
    let state: RoomServiceState = admit(
      admit(createMeetRoomSnapshot(), host),
      guest
    );
    state = choose(state, host, 'allow').state;
    const read = (accounts: string[]) =>
      run(state, host, { action: 'transcript.consent.read', accounts }).body;
    expect(read([host])).toMatchObject({
      fence: { ready: false },
      sourcesAllowed: false,
    });
    expect(read([host, guest])).toMatchObject({ sourcesAllowed: false });
    state = choose(state, guest, 'allow').state;
    state = { ...state, presence: { ...state.presence } };
    for (const [key, person] of Object.entries(state.presence))
      if ((person.accountId ?? person.userId) === guest)
        delete state.presence[key];
    expect(read([host, guest])).toMatchObject({ sourcesAllowed: true });
  });

  it('reports whether a chunk belongs to the running recording', () => {
    const state = choose(
      admit(createMeetRoomSnapshot(), host),
      host,
      'allow'
    ).state;
    const other = '00000000-0000-4000-8000-0000000000c4';
    const read = (current: RoomServiceState, id: string) =>
      run(current, host, { action: 'transcript.consent.read', sessionId: id })
        .body;
    expect(read(state, sessionId)).toMatchObject({ sessionActive: false });
    const started = run(
      state,
      host,
      { action: 'transcript.session', sessionId, active: true },
      new Set([host])
    ).state;
    expect(read(started, sessionId)).toMatchObject({ sessionActive: true });
    expect(read(started, other)).toMatchObject({ sessionActive: false });
  });

  it('keeps a recorded session distinct from a host connection gap', () => {
    const state = choose(
      admit(createMeetRoomSnapshot(), host),
      host,
      'allow'
    ).state;
    const started = run(
      state,
      host,
      { action: 'transcript.session', sessionId, active: true },
      new Set([host])
    ).state;
    const gap = run(
      started,
      host,
      { action: 'transcript.consent.read', sessionId },
      new Set()
    ).body;
    expect(gap).toMatchObject({ sessionActive: false, sessionRecorded: true });
    const stopped = run(
      started,
      host,
      { action: 'transcript.session', sessionId, active: false },
      new Set([host])
    ).state;
    expect(
      run(stopped, host, { action: 'transcript.consent.read', sessionId }).body
    ).toMatchObject({ sessionActive: false, sessionRecorded: false });
  });
});
