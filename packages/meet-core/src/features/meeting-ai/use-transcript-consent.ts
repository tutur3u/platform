'use client';

import { stampRoomCaptureResponse } from './room-capture-grant';
import { onRoomTranscriptChanged } from './room-capture-events';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  type MeetTranscriptConsent,
  readMeetTranscriptConsent,
  setMeetTranscriptChoice,
} from '@tuturuuu/internal-api';
import { hashMiraConsentText } from '../live-assistant/mira-consent-box';
import {
  classifySelfFailure,
  isStaleSelfNotice,
  setSelfTranscriptChoice,
} from './self-api';
import {
  confirmSelfNotice,
  holdSelfCapture,
  markSelfIneligible,
  releaseSelfCapture,
  selfHoldEpoch,
} from './self-hold';
import { roomMiraConsentKey } from '../call/components/room-mira-key';
import { readSelfRoom } from './self-room';
import { useEffect } from 'react';

export const transcriptConsentKey = (meetingId: string) => [
  'meet-transcript-consent',
  meetingId,
];

/**
 * Where a per-speaker choice is recorded and the notice the person saw. A
 * per-speaker Allow is refused without the shown notice text.
 */
export type SelfChoiceContext = {
  wsId: string;
  noticeText?: string;
  locale?: string;
};

/** Delays between reads of a room that could not be read. */
export const CONSENT_READ_BACKOFF_MS = [
  2000, 4000, 8000, 16_000, 30_000, 30_000,
];
/** After the backoff, a slow read keeps going so the notice can recover. */
export const CONSENT_READ_SLOW_MS = 60_000;
/** While a transcript runs or the caller still has to choose. */
export const CONSENT_FAST_REFRESH_MS = 5000;
/** After the caller chose and no transcript runs. */
export const CONSENT_SLOW_REFRESH_MS = 20_000;

function stoppedConsent(
  current: MeetTranscriptConsent | undefined,
  sessionId: string
) {
  if (
    !current?.available ||
    readSelfRoom(current).session?.sessionId !== sessionId
  )
    return current;
  return {
    ...current,
    active: false,
    activeSince: null,
    stoppedSessionId: sessionId,
    choice: null,
    fence: { ...current.fence, ready: false },
    session: null,
    captureGrant: undefined,
  };
}

const isConsentView = (value: unknown): value is MeetTranscriptConsent =>
  typeof value === 'object' &&
  value !== null &&
  'available' in value &&
  typeof value.available === 'boolean';

/**
 * The caller's own live transcript choice and the room's aggregate fence.
 * Refreshes quickly only while a session runs or a choice is still needed.
 */
export function useTranscriptConsent(
  meetingId: string,
  enabled = true,
  self?: SelfChoiceContext
) {
  const queryClient = useQueryClient();
  useEffect(() => {
    if (!enabled) return;
    const queryKey = transcriptConsentKey(meetingId);
    return onRoomTranscriptChanged(meetingId, (sessionId, active) => {
      void queryClient.cancelQueries({ queryKey, exact: true });
      if (active) void queryClient.invalidateQueries({ queryKey, exact: true });
      else
        queryClient.setQueryData<MeetTranscriptConsent>(queryKey, (current) =>
          stoppedConsent(current, sessionId)
        );
    });
  }, [enabled, meetingId, queryClient]);
  const query = useQuery({
    queryKey: transcriptConsentKey(meetingId),
    queryFn: async () => {
      const requestedAt = performance.now();
      const next = await readMeetTranscriptConsent(meetingId);
      const current = queryClient.getQueryData<MeetTranscriptConsent>(
        transcriptConsentKey(meetingId)
      );
      return stampRoomCaptureResponse(
        current?.available && current.stoppedSessionId
          ? (stoppedConsent(next, current.stoppedSessionId) ?? next)
          : next,
        requestedAt
      );
    },
    enabled,
    refetchInterval: (current) => {
      const data = current.state.data;
      // A room that could not be read is unknown, never room capture; read
      // it again with a backoff, then slowly.
      if (!data && current.state.status === 'error')
        return (
          CONSENT_READ_BACKOFF_MS[current.state.errorUpdateCount - 1] ??
          CONSENT_READ_SLOW_MS
        );
      if (!data?.available) return false;
      return data.active || data.choice === null
        ? CONSENT_FAST_REFRESH_MS
        : CONSENT_SLOW_REFRESH_MS;
    },
    // The host's capture grant lasts only a few seconds and is renewed by
    // this read, so it keeps running while the meeting tab is in the
    // background; otherwise capture silently stops when the host switches tabs.
    refetchIntervalInBackground: true,
    retry: false,
  });
  const consent = query.isError ? undefined : query.data;
  // In a per-speaker meeting the choice goes through the Meet server, which
  // also settles the participant's own legal record.
  const submit = async (
    current: MeetTranscriptConsent | undefined,
    choice: 'allow' | 'decline',
    starting = false
  ): Promise<{ next: MeetTranscriptConsent; perSpeaker: boolean }> => {
    if (self && readSelfRoom(current).mode === 'self') {
      if (!current?.available) throw new Error('The transcript is unavailable');
      // An Allow is only valid for the notice the person saw; a decline is
      // always recorded.
      if (choice === 'allow' && !self.noticeText)
        throw new Error('The per-speaker notice was not shown');
      const next = await setSelfTranscriptChoice(self.wsId, meetingId, {
        choice,
        noticeVersion: current.version,
        locale: self.locale ?? 'en',
        textHash: await hashMiraConsentText(self.noticeText ?? ''),
        ...(choice === 'allow'
          ? { sessionId: readSelfRoom(current).session?.sessionId }
          : {}),
      });
      return {
        next: isConsentView(next)
          ? next
          : await readMeetTranscriptConsent(meetingId),
        perSpeaker: true,
      };
    }
    return {
      next: await setMeetTranscriptChoice(
        meetingId,
        choice,
        current?.available ? current.version : '',
        starting ? null : readSelfRoom(current).session?.sessionId
      ),
      perSpeaker: false,
    };
  };
  const refresh = async () => {
    const queryKey = transcriptConsentKey(meetingId);
    await queryClient.cancelQueries({ queryKey, exact: true });
    await queryClient.invalidateQueries({ queryKey, exact: true });
  };
  const choose = useMutation({
    mutationFn: (choice: 'allow' | 'decline') => submit(consent, choice),
    // A decline stops this device's own capture before the request is sent,
    // and keeps it stopped if the request fails. An Allow remembers the
    // latest hold it follows, so it never undoes a decline made after it.
    onMutate: (choice) =>
      choice === 'decline'
        ? { since: holdSelfCapture(meetingId) }
        : { since: selfHoldEpoch(meetingId) },
    onSuccess: ({ next, perSpeaker }, choice, context) => {
      queryClient.setQueryData<MeetTranscriptConsent>(
        transcriptConsentKey(meetingId),
        (current) => {
          if (!current?.available) return next;
          if (
            next.available &&
            (next.captureRevision ?? 0) < (current.captureRevision ?? 0)
          )
            return current;
          if (
            current.stoppedSessionId &&
            readSelfRoom(next).session?.sessionId === current.stoppedSessionId
          )
            return current;
          return next;
        }
      );
      // Any recorded per-speaker choice answers the notice; only an Allow
      // lifts a hold.
      if (perSpeaker) confirmSelfNotice(meetingId);
      if (choice === 'allow') releaseSelfCapture(meetingId, context?.since);
    },
    onError: (error) => {
      // Someone the server will not let contribute here stops being asked.
      if (classifySelfFailure(error) === 'not_eligible')
        markSelfIneligible(meetingId);
      // The notice changed since it was shown; show the current one. A Mira
      // on for the other notice is asked again in the Mira notice too.
      if (isStaleSelfNotice(error)) {
        void refresh();
        void queryClient.invalidateQueries({
          queryKey: roomMiraConsentKey(meetingId),
        });
      }
    },
  });
  /**
   * Records the caller's Allow on the current notice, so a host who starts
   * at once is never left pending. It always reads the room itself, never a
   * cached or in-flight read that may predate a mode change: a per-speaker
   * meeting asks each person, the host included, in the notice instead, and
   * nothing is released for it.
   */
  const ensureAllowed = async () => {
    const current = await readMeetTranscriptConsent(meetingId);
    queryClient.setQueryData(transcriptConsentKey(meetingId), current);
    if (!current?.available || current.active) return;
    if (readSelfRoom(current).mode === 'self') return;
    const since = selfHoldEpoch(meetingId);
    const { next } = await submit(current, 'allow', true);
    queryClient.setQueryData(transcriptConsentKey(meetingId), next);
    releaseSelfCapture(meetingId, since);
  };
  return { consent, choose, ensureAllowed, refresh, isError: query.isError };
}
