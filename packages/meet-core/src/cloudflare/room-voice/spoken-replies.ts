import { MIRA_SPOKEN_REPLY_HOLD_MS } from '@tuturuuu/realtime/meet';
import type { RoomVoiceTicket, VoiceSource } from './contracts';
import { roomVoiceRequest } from './room';
import { sourceKey, type VoiceEnvironment } from './session-types';

type SpokenCandidate = {
  source: string;
  fence: string;
  startedAt: number;
  caption: string;
};

export function roomVoiceSpokenFences(sources: VoiceSource[]) {
  return new Map(
    sources.flatMap((source) =>
      source.spokenFence
        ? [[sourceKey(source), source.spokenFence] as const]
        : []
    )
  );
}

export function spokenMiraReplies(
  env: VoiceEnvironment,
  ticket: RoomVoiceTicket,
  fences: () => ReadonlyMap<string, string>,
  current: () => boolean
) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const cancel = () => clearTimeout(timer);
  const fence = (source: string) => {
    const disabled = env.MEET_MIRA_PROACTIVE_DISABLED?.trim().toLowerCase();
    return disabled && disabled !== 'false' && disabled !== '0'
      ? undefined
      : fences().get(source);
  };
  return {
    cancel,
    fence,
    stage(candidate: SpokenCandidate) {
      const { source, startedAt, caption } = candidate;
      if (candidate.fence !== fence(source) || !current()) return false;
      const separator = source.indexOf('/');
      if (separator <= 0) return false;
      const completedAt = Date.now();
      const turnId = crypto.randomUUID();
      cancel();
      timer = setTimeout(() => {
        if (!current() || candidate.fence !== fence(source)) return;
        void roomVoiceRequest(env, ticket, 'spoken-answer', {
          answer: {
            source: {
              sessionId: source.slice(0, separator),
              trackName: source.slice(separator + 1),
            },
            turnId,
            fence: candidate.fence,
            startedAt,
            completedAt,
            caption,
          },
        }).catch(() =>
          console.warn('Meet room voice could not post the proactive answer')
        );
      }, MIRA_SPOKEN_REPLY_HOLD_MS);
      return true;
    },
  };
}

export type SpokenMiraReplies = ReturnType<typeof spokenMiraReplies>;
