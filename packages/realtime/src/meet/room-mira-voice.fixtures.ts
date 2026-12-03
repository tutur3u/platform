import {
  admitOrHold,
  createMeetRoomSnapshot,
  meetRealtimeTokenPayloadSchema,
} from './index';
import { endMira } from './room-mira.fixtures';
import { MIRA_ROOM_NOTICE_VERSION } from './room-mira-acceptance';
import { applyRoomMiraVoice } from './room-mira-voice';
import type { RoomServiceState } from './room-service';
import { MEET_TRANSCRIPT_NOTICE_VERSION } from './room-transcript-consent';

const meetingId = '5e5217de-9bb3-4e20-8d99-526ad3e7e34f';
export const sessionId = '5e5217de-9bb3-4e20-8d99-526ad3e7e34a';
export const host = meetRealtimeTokenPayloadSchema.parse({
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
export const attendee = {
  ...host,
  role: 'speaker' as const,
  userId: '9b5c036d-d38d-4c12-b8e8-2e0b2b4a2691',
};
/** The attendee as a full workspace member (MEMBER, not GUEST). */
export const memberAttendee = {
  ...attendee,
  scopes: ['meet:server', 'meet:workspace-member'],
};
/** An event-room participant admitted without a waiting room. */
export const eventAttendee = {
  ...attendee,
  eventRoom: {
    waitingRoom: false,
    allowAnonymousGuests: false,
    recording: false,
    transcription: true,
    mira: true,
    pinnedQr: false,
  },
};
export const voiceWorker = {
  ...host,
  scopes: ['meet:server', 'meet:live-server'],
};

export function roomVoiceFixture(
  additionalSpeakers = 0,
  settings?: RoomServiceState['settings'],
  transcript = false,
  speaker: typeof attendee = attendee
) {
  const joined = new Date().toISOString();
  const initial = admitOrHold(createMeetRoomSnapshot(), host, joined).state;
  let state: RoomServiceState = admitOrHold(initial, speaker, joined).state;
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
      this.patchSettings({ miraProactive: false });
    },
    patchSettings(patch: Partial<NonNullable<RoomServiceState['settings']>>) {
      state = {
        ...state,
        settings: { shareNotes: false, ...state.settings, ...patch },
      };
    },
    makeSpeakerExternal() {
      const speaker = state.presence[attendee.userId];
      if (!speaker) throw new Error('Missing speaker');
      speaker.external = true;
    },
    reconsent() {
      const choices = state.miraRoom!.choices;
      const choice = choices[attendee.userId];
      if (!choice) throw new Error('Expected a room choice');
      choices[attendee.userId] = { ...choice, revision: 2 };
    },
  };
}
