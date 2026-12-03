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

/** Maps the room voice publication state into the participant display. */
export function resolveMiraVoicePhase(
  voice: MiraRoomVoiceSnapshot | null | undefined,
  options?: { canHear?: boolean }
): Exclude<MiraVisualState, 'chat'> {
  if (!voice) return 'listening';
  if (voice.muted) return 'muted';
  if (voice.phase === 'speaking' || voice.speaking) {
    return 'speaking';
  }
  if (voice.phase === 'thinking') return 'thinking';
  if (
    options?.canHear !== false &&
    voice.phase === 'hearing-you' &&
    voice.hearingSelf === true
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
  const controller = useMiraRoomVoice({
    meetingId,
    voice,
    available: Boolean(accountId) && roomMira.data?.available === true,
  });
  // Once per ending: everyone hears about the reopen limit, and whoever
  // manages Mira learns why she left so they can fix it or invite her again.
  const notifiedAt = useRef(endNotice?.at);
  const canManage = controller.canManage;
  useEffect(() => {
    if (!endNotice || notifiedAt.current === endNotice.at) return;
    notifiedAt.current = endNotice.at;
    if (endNotice.reason === 'reopen-limit')
      toast.info(t('ended_reopen_limit'));
    else if (canManage) toast.info(t(`ended.${endNotice.reason}`));
  }, [canManage, endNotice, t]);
  return (
    <MiraRoomVoiceContext.Provider value={controller}>
      {children}
    </MiraRoomVoiceContext.Provider>
  );
}

/** Resolves all live state and controls needed to render MiraParticipant in CallStage. */
export function useMiraStageTile(room: {
  state: {
    liveAssistant?: { sessionId: string; ownerId: string };
    miraVoice?: MiraRoomVoiceSnapshot | null;
    miraVoiceCaptions?: { sessionId: string; text: string; at: number }[];
    selfUserId: string | null;
  };
  media?: { audioEnabled?: boolean };
}) {
  const ctx = useMiraRoomVoiceContext();
  const mira = room.state.liveAssistant;
  const voice = room.state.miraVoice ?? ctx?.voice ?? null;
  const micOn = Boolean(room.media?.audioEnabled);
  const hasLocalSlot =
    ctx?.hasSourceSlot === true && ctx.sourceUserId === room.state.selfUserId;
  return {
    hasMira: Boolean(mira || voice),
    sessionId: mira?.sessionId ?? voice?.id,
    state: voice
      ? resolveMiraVoicePhase(voice, {
          canHear: hasLocalSlot && micOn,
        })
      : undefined,
    caption: room.state.miraVoiceCaptions?.at(-1)?.text,
    roomVoice:
      voice && ctx
        ? {
            controller: ctx,
            hasLocalSlot,
            micOn,
            level:
              hasLocalSlot && micOn && voice.hearingSelf
                ? (voice.inputLevel ?? 0)
                : 0,
          }
        : undefined,
  };
}
