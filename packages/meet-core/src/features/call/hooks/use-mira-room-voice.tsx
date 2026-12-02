'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  controlMeetRoomVoice,
  getMeetRoomVoice,
  type MeetRoomVoiceControl,
} from '@tuturuuu/internal-api';
import { toast } from '@tuturuuu/ui/sonner';
import { useTranslations } from 'next-intl';
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { miraSettingBlock } from '../../meet-ai-refusal/mira-blocked-notice';
import { useRoomMiraConsent } from '../components/use-room-mira';
import type { CallMiraVoice, CallState } from '../lib/call-state';

export type MiraRoomVoicePhase =
  | 'listening'
  | 'hearing-you'
  | 'thinking'
  | 'speaking';

export type MiraRoomVoiceEndNotice = NonNullable<CallState['miraVoiceEnd']>;

export type MiraRoomVoiceSnapshot = CallMiraVoice & {
  phase?: MiraRoomVoicePhase;
  inputLevel?: number;
  consentedCount?: number;
};

export type MiraVisualState =
  | 'listening'
  | 'hearing-you'
  | 'thinking'
  | 'speaking'
  | 'muted'
  | 'chat';

/** Maps the live room-voice state plus local hearing/speaking cues into a visual phase. */
export function resolveMiraVoicePhase(
  voice: MiraRoomVoiceSnapshot | null | undefined,
  options?: {
    canHear?: boolean;
    localHearing?: boolean;
    speakingOverride?: boolean;
  }
): Exclude<MiraVisualState, 'chat'> {
  if (!voice) return options?.speakingOverride ? 'speaking' : 'listening';
  if (voice.muted) return 'muted';
  if (
    voice.phase === 'speaking' ||
    voice.speaking ||
    options?.speakingOverride
  ) {
    return 'speaking';
  }
  if (voice.phase === 'thinking') return 'thinking';
  if (
    options?.canHear !== false &&
    (voice.phase === 'hearing-you' ||
      (voice.inputLevel ?? 0) >= 12 ||
      options?.localHearing)
  ) {
    return 'hearing-you';
  }
  return 'listening';
}

const voiceQueryKey = (
  meetingId: string,
  voice: MiraRoomVoiceSnapshot | null
) =>
  [
    'meet-room-voice',
    meetingId,
    voice?.id ?? null,
    voice?.slotRevision ?? 0,
  ] as const;

export interface MiraRoomVoiceController {
  meetingId: string;
  available: boolean;
  loaded: boolean;
  voice: MiraRoomVoiceSnapshot | null;
  canManage: boolean;
  consented: boolean;
  hasSourceSlot: boolean;
  sourceUserId?: string;
  sourceCapacityReached: boolean;
  busy: boolean;
  blockedError: unknown;
  invite: (mode?: CallMiraVoice['mode']) => void;
  remove: () => void;
  toggleMute: () => void;
  toggleMode: () => void;
  toggleConsent: () => void;
  retry: () => void;
}

/**
 * Shared TanStack Query controller for Mira's room voice presence, participant
 * hearing consent, and host controls (invite, mute, response mode, remove).
 */
export function useMiraRoomVoice({
  meetingId,
  voice,
  available,
}: {
  meetingId: string;
  voice?: MiraRoomVoiceSnapshot | null;
  available: boolean;
}): MiraRoomVoiceController {
  const t = useTranslations('meet.call.miraVoice');
  const client = useQueryClient();
  const liveVoice = voice ?? null;
  const apiReady =
    available &&
    Boolean(meetingId) &&
    typeof getMeetRoomVoice === 'function' &&
    typeof controlMeetRoomVoice === 'function';
  const query = useQuery({
    queryKey: voiceQueryKey(meetingId, liveVoice),
    queryFn: () => getMeetRoomVoice(meetingId),
    enabled: apiReady,
    retry: false,
  });
  const control = useMutation({
    mutationFn: (input: MeetRoomVoiceControl) =>
      controlMeetRoomVoice(meetingId, input),
    onSettled: () =>
      client.invalidateQueries({ queryKey: ['meet-room-voice', meetingId] }),
    onError: (error) => {
      if (
        error instanceof Error &&
        'code' in error &&
        error.code === 'MIRA_ROOM_VOICE_DAILY_LIMIT'
      )
        toast.error(t('daily_limit'));
      else if (!miraSettingBlock(error)) toast.error(t('failed'));
    },
  });

  const activeVoice =
    liveVoice ?? (query.data?.voice as MiraRoomVoiceSnapshot | null) ?? null;
  const canManage = query.data?.canManage === true;
  const consented = query.data?.consented === true;
  const hasSourceSlot = query.data?.hasSourceSlot === true;
  const sourceUserId = query.data?.sourceUserId;
  const sourceCapacityReached = query.data?.sourceCapacityReached === true;
  const blockedError =
    control.error && miraSettingBlock(control.error) ? control.error : null;

  const { mutate, variables } = control;
  const invite = useCallback(
    (mode: CallMiraVoice['mode'] = 'addressed') =>
      mutate({ action: 'invite', mode }),
    [mutate]
  );
  const remove = useCallback(() => mutate({ action: 'remove' }), [mutate]);
  const toggleMute = useCallback(() => {
    if (!activeVoice) return;
    mutate({ action: 'mute', muted: !activeVoice.muted });
  }, [activeVoice, mutate]);
  const toggleMode = useCallback(() => {
    if (!activeVoice) return;
    mutate({
      action: 'mode',
      mode: activeVoice.mode === 'addressed' ? 'proactive' : 'addressed',
    });
  }, [activeVoice, mutate]);
  const toggleConsent = useCallback(() => {
    if (!activeVoice) return;
    mutate({
      action: 'consent',
      sessionId: activeVoice.id,
      allowed: !consented,
    });
  }, [activeVoice, consented, mutate]);
  const retry = useCallback(() => {
    if (variables) mutate(variables);
  }, [mutate, variables]);

  return useMemo(
    () => ({
      meetingId,
      available: apiReady,
      loaded: Boolean(query.data),
      voice: activeVoice,
      canManage,
      consented,
      hasSourceSlot,
      sourceUserId,
      sourceCapacityReached,
      busy: control.isPending,
      blockedError,
      invite,
      remove,
      toggleMute,
      toggleMode,
      toggleConsent,
      retry,
    }),
    [
      meetingId,
      apiReady,
      query.data,
      activeVoice,
      canManage,
      consented,
      hasSourceSlot,
      sourceUserId,
      sourceCapacityReached,
      control.isPending,
      blockedError,
      invite,
      remove,
      toggleMute,
      toggleMode,
      toggleConsent,
      retry,
    ]
  );
}

const MiraRoomVoiceContext = createContext<MiraRoomVoiceController | null>(
  null
);

export function useMiraRoomVoiceContext() {
  return useContext(MiraRoomVoiceContext);
}

/** Provides one shared room-voice controller to header, stage tile, and roster. */
export function MiraRoomVoiceProvider({
  meetingId,
  accountId,
  voice,
  endNotice,
  children,
}: {
  meetingId: string;
  accountId?: string;
  voice?: MiraRoomVoiceSnapshot | null;
  endNotice?: MiraRoomVoiceEndNotice;
  children: ReactNode;
}) {
  const t = useTranslations('meet.call.miraVoice');
  const roomMira = useRoomMiraConsent(meetingId, Boolean(accountId));
  // Tell everyone once per ending, not on every render of the call.
  const notifiedAt = useRef(endNotice?.at);
  useEffect(() => {
    if (!endNotice || notifiedAt.current === endNotice.at) return;
    notifiedAt.current = endNotice.at;
    if (endNotice.reason === 'reopen-limit')
      toast.info(t('ended_reopen_limit'));
  }, [endNotice, t]);
  const controller = useMiraRoomVoice({
    meetingId,
    voice,
    available: Boolean(accountId) && roomMira.data?.available === true,
  });
  return (
    <MiraRoomVoiceContext.Provider value={controller}>
      {children}
    </MiraRoomVoiceContext.Provider>
  );
}

/**
 * Samples the local microphone MediaStream at ~10 Hz into a 0..100 level so the
 * Mira participant orb reacts immediately while a consenting user speaks.
 */
export function useLocalMicLevel(
  stream: MediaStream | null | undefined,
  active: boolean
): number {
  const [level, setLevel] = useState(0);
  useEffect(() => {
    if (
      !active ||
      !stream ||
      typeof window === 'undefined' ||
      typeof AudioContext === 'undefined'
    ) {
      setLevel(0);
      return;
    }
    const audioTracks = stream.getAudioTracks?.() ?? [];
    if (
      !audioTracks.some(
        (track) => track.enabled && track.readyState !== 'ended'
      )
    ) {
      setLevel(0);
      return;
    }
    let ctx: AudioContext | null = null;
    let source: MediaStreamAudioSourceNode | null = null;
    let timer: ReturnType<typeof setInterval> | null = null;
    try {
      ctx = new AudioContext();
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      source = ctx.createMediaStreamSource(stream);
      source.connect(analyser);
      const samples = new Uint8Array(analyser.fftSize);
      timer = setInterval(() => {
        analyser.getByteTimeDomainData(samples);
        let sum = 0;
        for (let i = 0; i < samples.length; i += 1) {
          const normalized = ((samples[i] ?? 128) - 128) / 128;
          sum += normalized * normalized;
        }
        const rms = Math.sqrt(sum / samples.length);
        setLevel(Math.min(100, Math.round(rms * 320)));
      }, 100);
    } catch {
      setLevel(0);
    }
    return () => {
      if (timer) clearInterval(timer);
      try {
        source?.disconnect();
      } catch {
        // Ignore teardown errors on already-closed nodes.
      }
      if (ctx) void ctx.close().catch(() => undefined);
    };
  }, [stream, active]);
  return level;
}

/** Resolves all live state and controls needed to render MiraParticipant in CallStage. */
export function useMiraStageTile(room: {
  state: {
    liveAssistant?: { sessionId: string; ownerId: string };
    miraVoice?: MiraRoomVoiceSnapshot | null;
    miraVoiceCaptions?: { sessionId: string; text: string; at: number }[];
    selfUserId: string | null;
    stage: { activeSpeakerIds?: readonly string[] };
  };
  media?: { audioEnabled?: boolean };
  localStream?: MediaStream | null;
}) {
  const ctx = useMiraRoomVoiceContext();
  const mira = room.state.liveAssistant;
  const voice = room.state.miraVoice ?? ctx?.voice ?? null;
  const micOn = Boolean(room.media?.audioEnabled);
  const hasLocalSlot =
    ctx?.hasSourceSlot === true && ctx.sourceUserId === room.state.selfUserId;
  const localMicLevel = useLocalMicLevel(
    room.localStream,
    Boolean(voice && !voice.muted && hasLocalSlot && micOn)
  );
  const selfSpeaking = Boolean(
    room.state.selfUserId &&
    room.state.stage.activeSpeakerIds?.includes(room.state.selfUserId)
  );
  const localHearing = Boolean(
    voice &&
    !voice.muted &&
    hasLocalSlot &&
    micOn &&
    (localMicLevel >= 12 || selfSpeaking)
  );
  return {
    hasMira: Boolean(mira || voice),
    sessionId: mira?.sessionId ?? voice?.id,
    state: voice
      ? resolveMiraVoicePhase(voice, {
          canHear: hasLocalSlot && micOn,
          localHearing,
        })
      : undefined,
    caption: room.state.miraVoiceCaptions?.at(-1)?.text,
    roomVoice:
      voice && ctx
        ? {
            controller: ctx,
            hasLocalSlot,
            micOn,
            level: hasLocalSlot
              ? Math.max(voice.inputLevel ?? 0, localMicLevel)
              : 0,
          }
        : undefined,
  };
}
