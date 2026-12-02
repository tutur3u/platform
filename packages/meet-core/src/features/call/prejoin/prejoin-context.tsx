'use client';

import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import { guestMediaRequest } from './guest-prejoin-media';
import { optimisticMeetings } from './optimistic-meeting';
import { type PrejoinCapture, usePrejoinCapture } from './use-prejoin-capture';

/** What the pre-join stage shows before the room has reported anything. */
export type PrejoinInfo = {
  meetingId: string;
  meetingName: string;
  displayName: string;
  avatarUrl?: string;
  leaveHref: string;
  guest?: boolean;
};

/**
 * Join pressed before the room could take it. The stage keeps the request and
 * joins once the room is ready, instead of making the person press again.
 */
export type PrejoinJoinIntent = {
  requested: boolean;
  request: () => void;
  cancel: () => void;
};

type PrejoinValue = {
  capture: PrejoinCapture;
  info: PrejoinInfo;
  joinIntent: PrejoinJoinIntent;
  /** Started from New meeting on this device, so the viewer is its host. */
  instant: boolean;
};

const PrejoinContext = createContext<PrejoinValue | null>(null);

/**
 * Keeps one local preview alive from the first connecting frame through the
 * ready and waiting states, so the camera and microphone choices survive the
 * switch from the device gate to the connected room. A meeting started from
 * the Meetings page hands over its media choices and any early Join press.
 */
export function PrejoinProvider({
  info,
  children,
}: {
  info: PrejoinInfo;
  children: ReactNode;
}) {
  const [handoff] = useState(() =>
    info.guest ? null : optimisticMeetings.forMeeting(info.meetingId)
  );
  const capture = usePrejoinCapture(
    info.guest
      ? (guestMediaRequest(info.meetingId)?.preferences ?? {
          audioEnabled: false,
          videoEnabled: false,
          audioDeviceId: '',
          videoDeviceId: '',
          outputDeviceId: '',
        })
      : handoff?.media,
    handoff
      ? (kind) => optimisticMeetings.adopt(handoff.attempt, kind)
      : undefined
  );
  const [requested, setRequested] = useState(handoff?.joinRequested ?? false);
  // The room stage owns the meeting from here; the Meetings page entry ends.
  // Declared after the capture so its effects adopt the live preview first.
  useEffect(() => {
    if (handoff) optimisticMeetings.clear(handoff.attempt);
  }, [handoff]);
  const request = useCallback(() => setRequested(true), []);
  const cancel = useCallback(() => setRequested(false), []);
  const joinIntent = useMemo(
    () => ({ requested, request, cancel }),
    [cancel, request, requested]
  );
  // A meeting started from the Meetings page goes back there, not to the
  // meeting's details.
  const value = handoff ? { ...info, leaveHref: handoff.leaveHref } : info;
  return (
    <PrejoinContext.Provider
      value={{ capture, info: value, instant: handoff !== null, joinIntent }}
    >
      {children}
    </PrejoinContext.Provider>
  );
}

/** The shared preview, or null when the redesigned join flow is off. */
export function usePrejoin() {
  return useContext(PrejoinContext)?.capture ?? null;
}

export function usePrejoinInfo() {
  return useContext(PrejoinContext)?.info ?? null;
}

/** True for a meeting this device just started, before the room confirms the host. */
export function usePrejoinInstant() {
  return useContext(PrejoinContext)?.instant ?? false;
}

export function usePrejoinJoinIntent() {
  return useContext(PrejoinContext)?.joinIntent ?? null;
}

/** True when the redesigned Meet flow is on; the provider only mounts with it. */
export function useMeetUxV2() {
  return useContext(PrejoinContext) !== null;
}
