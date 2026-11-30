'use client';

import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo } from 'react';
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
 * allowed room capture, and which capture mode the room runs.
 */
export function useMeetingAiSettings(meetingId: string, enabled: boolean) {
  const { consent, isError } = useTranscriptConsent(meetingId, enabled);
  const { held } = useSelfCaptureFlags(meetingId);
  const queryClient = useQueryClient();
  useEffect(() => {
    if (!enabled) return;
    return onRoomCaptureInvalidated(meetingId, () => {
      const queryKey = transcriptConsentKey(meetingId);
      void queryClient
        .cancelQueries({ queryKey })
        .then(() => queryClient.invalidateQueries({ queryKey }));
    });
  }, [enabled, meetingId, queryClient]);
  const captureGrant = useMemo(
    () =>
      enabled && !isError && !held ? readRoomCaptureGrant(consent) : undefined,
    [consent, enabled, held, isError]
  );
  return {
    consentReady: !!consent?.available && consent.fence.ready,
    captureGrant,
    captureMode: readSelfRoom(consent).mode,
  };
}
