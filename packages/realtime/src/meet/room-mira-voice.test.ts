import { expect, it } from 'vitest';
import {
  admitOrHold,
  createMeetRoomSnapshot,
  meetRealtimeTokenPayloadSchema,
} from './index';
import { endMira } from './room-mira.fixtures';
import { MIRA_ROOM_NOTICE_VERSION } from './room-mira-acceptance';
import {
  applyRoomMiraVoice,
  MIRA_ROOM_VOICE_MAX_MS,
  roomMiraVoiceView,
} from './room-mira-voice';
import { liveRoomAnnouncements } from './room-live';
import type { RoomServiceState } from './room-service';
import { applySfuCommand } from './room-sfu';
import { roomVoiceAdapterSync } from './room-voice-adapter-contracts';
import { MEET_REALTIME_SCOPES } from './permissions';
import { MEET_TRANSCRIPT_NOTICE_VERSION } from './room-transcript-consent';

const meetingId = '5e5217de-9bb3-4e20-8d99-526ad3e7e34f';
const sessionId = '5e5217de-9bb3-4e20-8d99-526ad3e7e34a';
const host = meetRealtimeTokenPayloadSchema.parse({
  exp: 2_000_000_000,
  limits: {},
  roomId: 'room',
  mode: 'call',
  role: 'host',
  userId: '8b5c036d-d38d-4c12-b8e8-2e0b2b4a2691',
  meetingId,
  wsId: '0f1a64f7-780f-4d30-9d72-5530f204e95c',
  scopes: ['meet:server'],
});
const attendee = {
  ...host,
  role: 'speaker' as const,
  userId: '9b5c036d-d38d-4c12-b8e8-2e0b2b4a2691',
};
const voiceWorker = { ...host, scopes: ['meet:server', 'meet:live-server'] };

function fixture(
  additionalSpeakers = 0,
  settings?: RoomServiceState['settings'],
  transcript = false
) {
  const joined = new Date().toISOString();
  const initial = admitOrHold(createMeetRoomSnapshot(), host, joined).state;
  let state: RoomServiceState = admitOrHold(initial, attendee, joined).state;
  state = {
    ...state,
    ...(settings ? { settings } : {}),
    tracks: {
      mislabeledScreen: {
        userId: attendee.userId,
        trackName: 'not-a-microphone-screen_audio',
        sessionId: 'screen-audio-session',
        kind: 'audio',
      },
      mic: {
        userId: attendee.userId,
        trackName: 'speaker-audio',
        sessionId: 'mic-session',
        kind: 'audio',
      },
      screen: {
        userId: attendee.userId,
        trackName: 'speaker-screen',
        sessionId: 'screen-session',
        kind: 'screen_audio',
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
      choices: Object.fromEntries(
        [host, attendee].map((actor) => [
          actor.userId,
          {
            accountId: actor.userId,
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
  const extra = Array.from({ length: additionalSpeakers }, () => ({
    ...attendee,
    userId: crypto.randomUUID(),
  }));
  for (const actor of extra) {
    state = admitOrHold(state, actor, joined).state;
    const choice = state.miraRoom?.choices[attendee.userId];
    if (!choice || !state.miraRoom) throw new Error('Missing test consent');
    state.miraRoom.choices[actor.userId] = {
      ...choice,
      accountId: actor.userId,
    };
    state.tracks[actor.userId] = {
      sessionId: actor.userId,
      trackName: 'speaker-audio',
      kind: 'audio',
      userId: actor.userId,
    };
  }
  if (transcript) {
    state.transcriptConsent = {
      active: { accountId: host.userId, sessionId, since: 100 },
      choices: Object.fromEntries(
        [host, attendee, ...extra].map(({ userId }) => [
          userId,
          {
            choice: 'allow',
            version: MEET_TRANSCRIPT_NOTICE_VERSION,
            meetingId,
            accountId: userId,
            recordedAt: 100,
            revision: 1,
          },
        ])
      ),
    };
  }
  const connected = new Set(
    [host, attendee, ...extra].map(({ userId }) => userId)
  );
  return {
    extra,
    run(actor: typeof host, command: Record<string, unknown>, now = 10) {
      const result = applyRoomMiraVoice(
        state,
        actor,
        { scope: 'meeting-voice', ...command },
        true,
        connected,
        now
      );
      if (!result) throw new Error('Expected a voice command');
      state = result.state;
      return result;
    },
    disconnectSpeaker() {
      connected.delete(attendee.userId);
    },
    holdSpeaker() {
      state.waiting[attendee.userId] = {
        userId: attendee.userId,
        displayName: 'Attendee',
        requestedAt: joined,
      };
    },
    makeSpeakerGuest() {
      const speaker = state.presence[attendee.userId];
      if (!speaker) throw new Error('Missing speaker');
      speaker.guest = true;
    },
    endForMinor() {
      const result = endMira(
        state,
        attendee.userId,
        'minor_reported',
        'speaker'
      );
      if (result.status) throw new Error('Could not end Mira acceptance');
      state = result.state;
    },
    withdrawTranscript(accountId: string) {
      const choice = state.transcriptConsent?.choices[accountId];
      if (!choice) throw new Error('Missing transcript choice');
      choice.choice = 'decline';
      choice.revision++;
    },
    addHumanReply(at: number) {
      state = {
        ...state,
        chat: [
          {
            type: 'chat.message',
            id: 'human-reply',
            body: 'Here is the answer.',
            userId: host.userId,
            displayName: 'Host',
            createdAt: new Date(at).toISOString(),
          },
        ],
      };
    },
    fillProactiveBudget(at: number) {
      state = {
        ...state,
        miraProactive: {
          reserved: Array.from({ length: 8 }, (_, index) => ({
            accountId: `other-${index}`,
            at,
          })),
        },
      };
    },
    disableProactive() {
      state = {
        ...state,
        settings: {
          shareNotes: false,
          ...state.settings,
          miraProactive: false,
        },
      };
    },
    reconsent() {
      const choices = state.miraRoom!.choices;
      const choice = choices[attendee.userId];
      if (!choice) throw new Error('Expected a room choice');
      choices[attendee.userId] = { ...choice, revision: 2 };
    },
  };
}

it('admits one host-invited session and releases only separately consented microphones', () => {
  const room = fixture();
  const invite = { action: 'invite', sessionId, mode: 'addressed' };
  expect(room.run(attendee, invite).status).toBe(403);
  expect(room.run(host, invite).status).toBeUndefined();
  expect(room.run(host, invite).status).toBe(409);
  expect(room.run(host, { action: 'sync', sessionId }).status).toBe(403);
  expect(
    room.run(voiceWorker, { action: 'sync', sessionId }).body
  ).toMatchObject({ sources: [] });
  expect(
    room.run(attendee, { action: 'consent', sessionId, allowed: true }).status
  ).toBeUndefined();
  expect(
    room.run(voiceWorker, { action: 'sync', sessionId }).body
  ).toMatchObject({
    sources: [{ trackName: 'speaker-audio', sessionId: 'mic-session' }],
  });
  expect(
    roomVoiceAdapterSync.safeParse(
      room.run(voiceWorker, { action: 'sync', sessionId }).body
    ).success
  ).toBe(true);
  expect(
    room.run(voiceWorker, { action: 'sync', sessionId, includeAccount: true })
      .body
  ).toMatchObject({
    sources: [{ accountId: attendee.userId, sessionId: 'mic-session' }],
  });
  room.run(host, { action: 'mute', sessionId, muted: true });
  expect(
    room.run(voiceWorker, { action: 'sync', sessionId }).body
  ).toMatchObject({
    voice: { muted: true },
    sources: [{ trackName: 'speaker-audio', sessionId: 'mic-session' }],
  });
  room.reconsent();
  expect(
    room.run(voiceWorker, { action: 'sync', sessionId }).body
  ).toMatchObject({ sources: [] });
});

it('fences media publication and captions after the host removes Mira', () => {
  const room = fixture();
  room.run(host, { action: 'invite', sessionId, mode: 'proactive' });
  const track = {
    action: 'track',
    sessionId,
    publisherId: 'bot',
    trackName: 'mira-test-audio',
  };
  expect(room.run(host, track).status).toBe(403);
  expect(room.run(voiceWorker, track).messages).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ type: 'track.published' }),
    ])
  );
  const caption = {
    action: 'activity',
    sessionId,
    caption: 'Hello',
    speaking: true,
  };
  const spoken = room.run(voiceWorker, caption);
  expect(spoken.messages).toEqual(
    expect.arrayContaining([
      { type: 'mira.voice.caption', sessionId, text: 'Hello' },
    ])
  );
  expect(JSON.stringify(spoken.state)).not.toContain('Hello');
  expect(room.run(host, { action: 'remove', sessionId }).messages).toEqual(
    expect.arrayContaining([
      { type: 'mira.voice', voice: null },
      expect.objectContaining({ type: 'track.closed' }),
    ])
  );
  expect(room.run(voiceWorker, caption).status).toBe(409);
  expect(
    room.run(voiceWorker, { action: 'end', sessionId }).status
  ).toBeUndefined();
});

it('replays the active voice indicator when a participant is admitted', () => {
  const room = fixture();
  const { state } = room.run(host, {
    action: 'invite',
    sessionId,
    mode: 'addressed',
  });
  expect(liveRoomAnnouncements(state, false, 11)).toEqual([
    {
      type: 'mira.voice',
      voice: {
        id: sessionId,
        expiresAt: 10 + MIRA_ROOM_VOICE_MAX_MS,
        mode: 'addressed',
        muted: false,
        speaking: false,
      },
    },
  ]);
  expect(
    liveRoomAnnouncements(state, false, 10 + MIRA_ROOM_VOICE_MAX_MS)
  ).toEqual([]);
});

it('rejects subscribing to Mira in a different room', () => {
  const room = fixture();
  const time = Date.now();
  room.run(host, { action: 'invite', sessionId, mode: 'addressed' }, time);
  const trackName = 'mira-test-audio';
  const { state } = room.run(
    voiceWorker,
    {
      action: 'track',
      sessionId,
      publisherId: 'bot',
      trackName,
    },
    time
  );
  const subscriber = {
    ...attendee,
    scopes: [MEET_REALTIME_SCOPES.sfuSubscribe],
  };
  const subscribe = {
    type: 'sfu.tracks.subscribe' as const,
    sessionId: 'receiver',
    tracks: [{ sessionId: 'bot', trackName }],
  };
  expect(applySfuCommand(state, subscribe, subscriber).sfu).not.toBeNull();
  expect(
    applySfuCommand(createMeetRoomSnapshot(), subscribe, subscriber).sfu
  ).toBeNull();
});

it('drops legacy hearing updates and tracks shared thinking, speaking, and consented count', () => {
  const room = fixture();
  room.run(host, { action: 'invite', sessionId, mode: 'addressed' });
  const consented = room.run(attendee, {
    action: 'consent',
    sessionId,
    allowed: true,
  });
  expect(consented.body).toMatchObject({
    voice: { consentedCount: 1 },
  });
  const hearing = room.run(voiceWorker, {
    action: 'activity',
    sessionId,
    speaking: false,
    phase: 'hearing-you',
    inputLevel: 64,
  });
  expect(hearing.messages).toBeUndefined();
  expect(hearing.directMessages).toBeUndefined();
  const legacyLevel = room.run(voiceWorker, {
    action: 'activity',
    sessionId,
    speaking: false,
    inputLevel: 64,
  });
  expect(legacyLevel.messages).toBeUndefined();
  expect(legacyLevel.directMessages).toBeUndefined();
  const thinking = room.run(voiceWorker, {
    action: 'activity',
    sessionId,
    speaking: false,
    phase: 'thinking',
    inputLevel: 0,
  });
  expect(thinking.body).toMatchObject({
    voice: { speaking: false, phase: 'thinking', inputLevel: 0 },
  });
  const speaking = room.run(voiceWorker, {
    action: 'activity',
    sessionId,
    speaking: true,
    phase: 'speaking',
    caption: 'I heard you!',
  });
  expect(speaking.body).toMatchObject({
    voice: { speaking: true, phase: 'speaking' },
  });
});

it('reports actual microphone slots privately and tells the fifth consenting speaker the room is at capacity', () => {
  const room = fixture(4);
  room.run(host, { action: 'invite', sessionId, mode: 'addressed' });
  for (const speaker of [attendee, ...room.extra])
    room.run(speaker, { action: 'consent', sessionId, allowed: true });
  expect(room.run(attendee, { action: 'state' }).body).toMatchObject({
    consented: true,
    hasSourceSlot: false,
  });
  const slots = [attendee, ...room.extra.slice(0, 3)].map(({ userId }) => ({
    sessionId: userId === attendee.userId ? 'mic-session' : userId,
    trackName: 'speaker-audio',
  }));
  const update = { action: 'source-slots', sessionId, slots, atCapacity: true };
  expect(room.run(host, update).status).toBe(403);
  expect(room.run(voiceWorker, update).messages).toEqual([
    {
      type: 'mira.voice',
      voice: expect.objectContaining({ slotRevision: 1 }),
    },
  ]);
  expect(room.run(attendee, { action: 'state' }).body).toMatchObject({
    hasSourceSlot: true,
    sourceUserId: attendee.userId,
    sourceCapacityReached: false,
  });
  const fifth = room.extra[3];
  if (!fifth) throw new Error('Missing fifth speaker');
  expect(room.run(fifth, { action: 'state' }).body).toMatchObject({
    consented: true,
    hasSourceSlot: false,
    sourceCapacityReached: true,
  });
});

it('returns the meeting language to the inviting Worker route', () => {
  const invite = { action: 'invite', sessionId, mode: 'addressed' };
  expect(
    fixture(0, { shareNotes: false, assistantLanguage: 'vi-VN' }).run(
      host,
      invite
    ).body
  ).toMatchObject({
    voice: { id: sessionId, muted: false },
    language: 'vi-VN',
  });
  const unset = fixture().run(host, invite).body as Record<string, unknown>;
  expect(unset.voice).toMatchObject({ id: sessionId });
  expect(unset.language).toBeUndefined();
});

function spokenFixture() {
  const room = fixture(0, { shareNotes: false, miraProactive: true }, true);
  room.run(host, { action: 'invite', sessionId, mode: 'proactive' }, 100);
  room.run(attendee, { action: 'consent', sessionId, allowed: true }, 101);
  const source = { sessionId: 'mic-session', trackName: 'speaker-audio' };
  room.run(
    voiceWorker,
    { action: 'source-slots', sessionId, slots: [source], atCapacity: false },
    102
  );
  const sync = room.run(voiceWorker, { action: 'sync', sessionId }, 103).body;
  const parsed = sync as { sources: Array<{ spokenFence?: string }> };
  const fence = parsed.sources[0]?.spokenFence;
  if (!fence) throw new Error('Missing spoken transcript fence');
  const completedAt = 2_000;
  return {
    room,
    completedAt,
    answer: {
      source,
      fence,
      startedAt: 1_000,
      completedAt,
      turnId: crypto.randomUUID(),
      caption: 'It is four.',
    },
  };
}

it('posts a consented spoken answer after the hold, once, under the shared budget', () => {
  const { room, answer, completedAt } = spokenFixture();
  const submit = (at: number) =>
    room.run(voiceWorker, { action: 'spoken-answer', sessionId, answer }, at);
  expect(submit(completedAt + 7_999).messages).toBeUndefined();
  expect(submit(completedAt + 8_000).messages).toMatchObject([
    {
      type: 'chat.message',
      id: `mira-voice-${answer.turnId}`,
      assistant: true,
      proactive: true,
      body: answer.caption,
    },
  ]);
  expect(submit(completedAt + 8_001).messages).toBeUndefined();
  for (let index = 0; index < 2; index++) {
    expect(
      room.run(
        voiceWorker,
        {
          action: 'spoken-answer',
          sessionId,
          answer: { ...answer, turnId: crypto.randomUUID() },
        },
        completedAt + 8_002 + index
      ).messages
    ).toHaveLength(1);
  }
  expect(
    room.run(
      voiceWorker,
      {
        action: 'spoken-answer',
        sessionId,
        answer: { ...answer, turnId: crypto.randomUUID() },
      },
      completedAt + 8_005
    ).messages
  ).toBeUndefined();
});

it.each([
  'guest speaker',
  'forged fence',
  'stale fence',
  'minor reported',
  'mic withdrawal',
  'transcript withdrawal',
  'different source',
  'human reply',
  'room switch',
] as const)('drops a spoken candidate on %s', (change) => {
  const { room, answer, completedAt } = spokenFixture();
  if (change === 'guest speaker') room.makeSpeakerGuest();
  if (change === 'forged fence') answer.fence = 'forged';
  if (change === 'stale fence') {
    room.reconsent();
    room.run(attendee, { action: 'consent', sessionId, allowed: true });
  }
  if (change === 'minor reported') room.endForMinor();
  if (change === 'mic withdrawal')
    room.run(attendee, { action: 'consent', sessionId, allowed: false });
  if (change === 'transcript withdrawal')
    room.withdrawTranscript(attendee.userId);
  if (change === 'different source') answer.source.sessionId = 'other-mic';
  if (change === 'human reply') room.addHumanReply(completedAt + 1);
  if (change === 'room switch') room.disableProactive();
  expect(
    room.run(
      voiceWorker,
      { action: 'spoken-answer', sessionId, answer },
      completedAt + 8_000
    ).messages
  ).toBeUndefined();
});

it('refuses spoken posting from Private Mira and shares the typed-room quota', () => {
  const { room, answer, completedAt } = spokenFixture();
  const post = { action: 'spoken-answer', sessionId, answer };
  const privateMira = {
    ...voiceWorker,
    scopes: [...voiceWorker.scopes, 'meet:private-mira'],
  };
  expect(room.run(privateMira, post, completedAt + 8_000).status).toBe(403);
  room.fillProactiveBudget(completedAt);
  expect(
    room.run(voiceWorker, post, completedAt + 8_000).messages
  ).toBeUndefined();
});
it('scopes repeated hearing updates to the current microphone without broadcasting or writing activity', () => {
  const room = fixture(1);
  const [listener] = room.extra;
  if (!listener) throw new Error('Missing listener');
  room.run(host, { action: 'invite', sessionId, mode: 'addressed' });
  for (const actor of [attendee, listener])
    room.run(actor, { action: 'consent', sessionId, allowed: true });
  const slots = ['mic-session', listener.userId].map((id) => ({
    sessionId: id,
    trackName: 'speaker-audio',
  }));
  const before = room.run(voiceWorker, {
    action: 'source-slots',
    sessionId,
    atCapacity: false,
    slots,
  }).state;
  for (const inputLevel of [12, 64, 33]) {
    const result = room.run(voiceWorker, {
      action: 'activity',
      sessionId,
      speaking: false,
      phase: 'hearing-you',
      inputLevel,
      source: 'mic-session/speaker-audio',
    });
    expect(result.state).toBe(before);
    expect(result.messages).toBeUndefined();
    expect(result.directMessages).toMatchObject([
      {
        userId: attendee.userId,
        message: {
          type: 'mira.voice',
          voice: { phase: 'hearing-you', inputLevel, hearingSelf: true },
        },
      },
    ]);
  }
  const cleared = room.run(voiceWorker, {
    action: 'activity',
    sessionId,
    speaking: false,
    phase: 'listening',
    inputLevel: 0,
    source: 'mic-session/speaker-audio',
  });
  expect(cleared.messages).toBeUndefined();
  expect(cleared.directMessages).toMatchObject([
    {
      userId: attendee.userId,
      message: { voice: { speaking: false } },
    },
  ]);
  expect(cleared.directMessages?.[0]?.message).not.toHaveProperty(
    'voice.hearingSelf'
  );
  room.run(attendee, { action: 'consent', sessionId, allowed: false });
  const revoked = room.run(voiceWorker, {
    action: 'activity',
    sessionId,
    speaking: false,
    phase: 'hearing-you',
    inputLevel: 64,
    source: 'mic-session/speaker-audio',
  });
  expect(revoked.messages).toBeUndefined();
  expect(revoked.directMessages).toBeUndefined();
});

it('strips old hearing state from the shared room view after an upgrade', () => {
  expect(
    roomMiraVoiceView({
      id: sessionId,
      ownerId: host.userId,
      mode: 'addressed',
      acceptanceRevision: 1,
      expiresAt: 1000,
      muted: false,
      speaking: false,
      phase: 'hearing-you',
      inputLevel: 42,
      consent: {},
    })
  ).toMatchObject({ phase: 'listening', inputLevel: 0 });
});

it('delivers a missed spoken answer only to the original admitted device', () => {
  const { room, answer, completedAt } = spokenFixture();
  const action = {
    action: 'spoken-missed',
    sessionId,
    source: 'mic-session/speaker-audio',
    turnId: answer.turnId,
  };
  const delivered = room.run(voiceWorker, action, completedAt);
  expect(delivered.messages).toBeUndefined();
  expect(delivered.directMessages).toEqual([
    {
      userId: attendee.userId,
      message: { type: 'mira.voice.spoken-missed', turnId: answer.turnId },
    },
  ]);
  room.makeSpeakerGuest();
  expect(
    room.run(voiceWorker, action, completedAt).directMessages
  ).toBeUndefined();
});

it.each([
  'client token',
  'non-service host',
  'waiting',
  'disconnected',
] as const)('does not deliver a missed answer for %s', (reason) => {
  const { room, answer, completedAt } = spokenFixture();
  if (reason === 'waiting') room.holdSpeaker();
  if (reason === 'disconnected') room.disconnectSpeaker();
  const actor =
    reason === 'client token'
      ? { ...attendee, scopes: [] }
      : reason === 'non-service host'
        ? host
        : voiceWorker;
  const result = room.run(
    actor,
    {
      action: 'spoken-missed',
      sessionId,
      source: 'mic-session/speaker-audio',
      turnId: answer.turnId,
    },
    completedAt
  );
  expect(result.directMessages).toBeUndefined();
  expect(result.messages).toBeUndefined();
  if (reason === 'client token' || reason === 'non-service host')
    expect(result.status).toBe(403);
});
