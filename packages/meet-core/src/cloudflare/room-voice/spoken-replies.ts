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
  let pending: { source: string; turnId: string } | undefined;
  const missed = (candidate: { source: string; turnId: string }) =>
    roomVoiceRequest(env, ticket, 'spoken-missed', candidate).catch(() =>
      console.warn('Meet room voice could not notify the asker')
    );
  const cancel = (refusedSource?: string) => {
    if (refusedSource && pending?.source !== refusedSource) return;
    clearTimeout(timer);
    if (refusedSource && pending) void missed(pending);
    pending = undefined;
  };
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
      const notice = { source, turnId };
      pending = notice;
      timer = setTimeout(() => {
        pending = undefined;
        if (!current() || candidate.fence !== fence(source)) {
          void missed(notice);
          return;
        }
        void roomVoiceRequest<{ notify?: true }>(env, ticket, 'spoken-answer', {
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
        }).then(
          (result) => {
            if (result?.notify) void missed(notice);
          },
          () => {
            void missed(notice);
          }
        );
      }, MIRA_SPOKEN_REPLY_HOLD_MS);
      return true;
    },
  };
}

export type SpokenMiraReplies = ReturnType<typeof spokenMiraReplies>;
