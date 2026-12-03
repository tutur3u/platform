import { z } from 'zod';
import { MEET_ASSISTANT_USER_ID } from './assistant-mentions';
import {
  isProactiveMember,
  isProactiveSkip,
  MEET_PROACTIVE_LIMITS,
  reserveMiraProactiveBudget,
} from './meet-proactive';
import { effectiveProactiveSettings } from './meet-proactive-settings';
import { retainRoomChat } from './room-chat';
import type { RoomMiraVoiceState } from './room-mira-voice';
import { isSelfSessionCapturing } from './room-self-capture-state';
import type {
  RoomChatMessage,
  RoomServiceResult,
  RoomServiceState,
} from './room-service';
import {
  isCurrentTranscriptAllow,
  meetTranscriptFence,
} from './room-transcript-consent';
import { roomVoiceSourceTrack } from './room-voice-adapter-contracts';
import { isPresentWorkspaceMember } from './room-workspace-members';

export const MIRA_SPOKEN_REPLY_HOLD_MS = 8_000;

export const spokenMiraAnswer = z.strictObject({
  source: roomVoiceSourceTrack,
  fence: z.string().min(1).max(256),
  turnId: z.uuid(),
  startedAt: z.number().int().positive(),
  completedAt: z.number().int().positive(),
  caption: z.string().trim().min(1).max(500),
});

type Source = z.infer<typeof roomVoiceSourceTrack> & {
  accountId: string;
  userId: string;
};
type Answer = z.infer<typeof spokenMiraAnswer>;

/**
 * Spoken answers follow the room's proactive settings: proactive answers
 * and spoken questions both on.
 */
function roomAllowsSpokenMira(
  state: RoomServiceState,
  voice: RoomMiraVoiceState
) {
  const settings = effectiveProactiveSettings(state.settings);
  return (
    voice.mode === 'proactive' &&
    !voice.muted &&
    settings.miraProactive &&
    settings.miraProactiveSpoken
  );
}

/** A members-only room answers the same people typed questions do. */
function inSpokenAudience(
  state: RoomServiceState,
  person: RoomServiceState['presence'][string]
) {
  return (
    effectiveProactiveSettings(state.settings).miraProactiveAudience !==
      'members' ||
    isProactiveMember({
      guest: person.guest,
      role: person.role,
      workspaceMember: isPresentWorkspaceMember(state, person.userId),
    })
  );
}

/** The RTC publication and transcript grant must describe the same current speaker. */
export function spokenMiraFence(
  state: RoomServiceState,
  voice: RoomMiraVoiceState,
  source: Source,
  meetingId: string,
  connected: ReadonlySet<string>,
  now: number
): string | undefined {
  const { accountId, userId } = source;
  const person = state.presence[userId];
  const choice = state.transcriptConsent?.choices[accountId];
  if (
    !roomAllowsSpokenMira(state, voice) ||
    !person ||
    person.guest ||
    !connected.has(userId) ||
    person.participantKind === 'guest' ||
    !inSpokenAudience(state, person) ||
    state.waiting[userId] ||
    !choice ||
    !isCurrentTranscriptAllow(state, meetingId, accountId)
  )
    return;
  const voiceRevision = voice.consent[accountId];
  const capture = state.selfCapture;
  if (capture?.mode === 'self') {
    const session = capture.session;
    const account = capture.accounts[accountId];
    if (
      !isSelfSessionCapturing(session, now) ||
      session.meetingId !== meetingId ||
      capture.revoked?.[accountId] ||
      account?.revoked ||
      !account?.legalAllow ||
      !account.committed ||
      account.committed.epoch !== account.epoch
    )
      return;
    return [
      session.sessionId,
      session.generation,
      account.epoch,
      choice.revision,
      voiceRevision,
    ].join(':');
  }
  const transcript = state.transcriptConsent;
  if (
    !transcript?.active ||
    !meetTranscriptFence(state, meetingId, connected).ready
  )
    return;
  return [
    transcript.active.sessionId,
    transcript.captureRevision ?? 0,
    choice.revision,
    voiceRevision,
  ].join(':');
}

/** Called in one room turn after the voice session and service identity are checked. */
export function postSpokenMiraAnswer(
  state: RoomServiceState,
  voice: RoomMiraVoiceState,
  sources: Source[],
  meetingId: string,
  connected: ReadonlySet<string>,
  now: number,
  answer: Answer
): RoomServiceResult {
  const rejected = { state, body: { accepted: false } };
  const notify = { state, body: { accepted: false, notify: true } };
  const { source } = answer;
  const { turnId, startedAt, completedAt, caption, fence } = answer;
  if (
    completedAt < startedAt ||
    now - completedAt < MIRA_SPOKEN_REPLY_HOLD_MS ||
    now - startedAt > MEET_PROACTIVE_LIMITS.maxAgeMs ||
    isProactiveSkip(caption) ||
    /^no[ _]+answer[.!]?$/iu.test(caption)
  )
    return rejected;
  const id = `mira-voice-${turnId}`;
  if (state.chat?.some((message) => message.id === id))
    return { state, body: { accepted: true } };
  const speaker = sources.find(
    ({ sessionId, trackName }) =>
      sessionId === source.sessionId && trackName === source.trackName
  );
  if (
    !speaker ||
    !voice.sourceSlots?.slots.some(
      (slot) =>
        slot.sessionId === source.sessionId &&
        slot.trackName === source.trackName
    ) ||
    spokenMiraFence(state, voice, speaker, meetingId, connected, now) !== fence
  )
    return notify;
  if (
    state.chat?.some(
      (message) =>
        !message.assistant &&
        !message.notice &&
        !message.replayed &&
        Date.parse(message.createdAt) >= startedAt
    )
  )
    return rejected;
  const settings = effectiveProactiveSettings(state.settings);
  const budget = reserveMiraProactiveBudget(
    state.miraProactive,
    speaker.accountId,
    now,
    id,
    {
      room: settings.miraProactiveRoomLimit,
      account: settings.miraProactiveAccountLimit,
    }
  );
  if (!budget.ok) return notify;
  const entry: RoomChatMessage = {
    type: 'chat.message',
    id,
    userId: MEET_ASSISTANT_USER_ID,
    assistant: true,
    proactive: true,
    displayName: 'Mira',
    body: caption,
    createdAt: new Date(now).toISOString(),
    retained: state.settings?.saveChat !== false,
  };
  return {
    state: {
      ...state,
      miraProactive: budget.state,
      chat: retainRoomChat([...(state.chat ?? []), entry]),
    },
    body: { accepted: true },
    messages: [entry],
  };
}
