'use client';

import { useQueryClient } from '@tanstack/react-query';
import { meetRoomTextLocale } from '@tuturuuu/realtime/meet';
import { useEffect, useMemo, useState } from 'react';
import { onRoomCaptureInvalidated } from './room-capture-events';
import { readRoomCaptureGrant } from './room-capture-grant';
import { useSelfCaptureFlags } from './self-hold';
import { readSelfRoom } from './self-room';
import {
  transcriptConsentKey,
  useTranscriptConsent,
} from './use-transcript-consent';

/**
 * The room-derived inputs of `useMeetingAi`: whether everyone present has
 * allowed room capture, which capture mode the room runs, and the room
 * language the host set, which the transcription hint and notes follow.
 */
export function useMeetingAiSettings(
  meetingId: string,
  enabled: boolean,
  roomLanguage?: string
) {
  const { consent, isError } = useTranscriptConsent(meetingId, enabled);
  const { held } = useSelfCaptureFlags(meetingId);
  const queryClient = useQueryClient();
  const [fresh, setFresh] = useState(() => ({
    meetingId,
    enabled: false,
    requestedAt: performance.now(),
    revision: 0,
  }));
  useEffect(() => {
    if (!enabled) {
      setFresh((current) => ({ ...current, enabled: false }));
      return;
    }
    const refresh = (revision?: number) => {
      const requestedAt = performance.now();
      setFresh((current) => ({
        meetingId,
        enabled: true,
        requestedAt,
        revision: Math.max(
          current.meetingId === meetingId ? current.revision : 0,
          revision ?? 0
        ),
      }));
      const queryKey = transcriptConsentKey(meetingId);
      void queryClient
        .cancelQueries({ queryKey })
        .then(() => queryClient.invalidateQueries({ queryKey }));
    };
    refresh();
    return onRoomCaptureInvalidated(meetingId, refresh);
  }, [enabled, meetingId, queryClient]);
  const captureGrant = useMemo(
    () =>
      enabled &&
      fresh.enabled &&
      !isError &&
      !held &&
      fresh.meetingId === meetingId
        ? readRoomCaptureGrant(consent, fresh)
        : undefined,
    [consent, enabled, fresh, held, isError, meetingId]
  );
  return {
    consentReady: !!consent?.available && consent.fence.ready,
    captureGrant,
    captureMode: readSelfRoom(consent).mode,
    language: meetRoomTextLocale(roomLanguage) ?? ('auto' as const),
  };
}
