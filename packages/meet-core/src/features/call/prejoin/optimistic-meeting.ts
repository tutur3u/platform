'use client';

import type { AbstractIntlMessages } from 'next-intl';
import { useSyncExternalStore } from 'react';
import { stopMediaStream } from '../lib/lobby-media';
import {
  createMeetingTitle,
  type MeetingTitleControl,
} from './meeting-title-control';
import type { PrejoinStartingMedia } from './use-prejoin-capture';

/**
 * An instant meeting between the New meeting click and the room's own
 * pre-join stage. The Meetings page shows the pre-join layout from this entry
 * while the meeting is created, the room route's loading state shows it again
 * while the room page renders, and the room's pre-join provider adopts the
 * join intent and media choices made in the meantime.
 */
export type OptimisticMeeting = {
  /** Distinguishes attempts, so a late reply never updates a newer one. */
  attempt: number;
  /** Editable from the first frame; saved once the meeting exists. */
  title: MeetingTitleControl;
  displayName: string;
  avatarUrl?: string;
  /** Where Back returns to once the room route has taken over. */
  leaveHref: string;
  /**
   * The page's locale messages, so a route loading screen that renders before
   * the room's own messages arrive can still show the same stage.
   */
  intl?: { locale: string; messages: AbstractIntlMessages };
  status:
    | { kind: 'creating' }
    | { kind: 'created'; meetingId: string; code: string }
    /** `signedOut`: the create was refused for a missing or expired session. */
    | { kind: 'failed'; signedOut?: boolean };
  /** Join was pressed before the room could take it; the room joins once ready. */
  joinRequested: boolean;
  media?: PrejoinStartingMedia;
};

type Patch = Partial<
  Pick<OptimisticMeeting, 'status' | 'joinRequested' | 'media'>
>;

let current: OptimisticMeeting | null = null;
let attempts = 0;
const listeners = new Set<() => void>();

export type ParkedMedia = {
  audio: MediaStream | null;
  video: MediaStream | null;
};

/**
 * Live preview streams between one stage unmounting and the next adopting
 * them, so the camera and microphone do not restart at each handoff. Streams
 * nobody adopts in time are stopped, so no track outlives the stages.
 */
const PARK_TIMEOUT_MS = 15_000;
let parked:
  | (ParkedMedia & { attempt: number; timer: ReturnType<typeof setTimeout> })
  | null = null;

function dropParked() {
  if (!parked) return;
  clearTimeout(parked.timer);
  stopMediaStream(parked.audio);
  stopMediaStream(parked.video);
  parked = null;
}

const isLive = (stream: MediaStream | null) =>
  !!stream && stream.getTracks().some((track) => track.readyState === 'live');

function emit() {
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

const read = () => current;

export const optimisticMeetings = {
  begin(
    info: Pick<
      OptimisticMeeting,
      'displayName' | 'avatarUrl' | 'leaveHref' | 'intl'
    > & { title: string }
  ) {
    dropParked();
    attempts += 1;
    current = {
      ...info,
      title: createMeetingTitle(info.title),
      attempt: attempts,
      status: { kind: 'creating' },
      joinRequested: false,
    };
    emit();
    return attempts;
  },
  update(attempt: number, patch: Patch) {
    if (current?.attempt !== attempt) return;
    current = { ...current, ...patch };
    emit();
  },
  clear(attempt?: number) {
    if (!current || (attempt !== undefined && current.attempt !== attempt))
      return;
    dropParked();
    current = null;
    emit();
  },
  /**
   * Keeps a stage's live streams for the next stage of the same meeting. A
   * stage with nothing to hand over leaves earlier parked streams waiting.
   */
  park(attempt: number, media: ParkedMedia) {
    if (!media.audio && !media.video) return;
    if (parked) {
      // Streams parked again stay live; only the ones replaced are stopped.
      clearTimeout(parked.timer);
      for (const stream of [parked.audio, parked.video])
        if (stream !== media.audio && stream !== media.video)
          stopMediaStream(stream);
      parked = null;
    }
    if (current?.attempt !== attempt) {
      stopMediaStream(media.audio);
      stopMediaStream(media.video);
      return;
    }
    parked = {
      ...media,
      attempt,
      timer: setTimeout(dropParked, PARK_TIMEOUT_MS),
    };
  },
  /** Takes a parked stream that is still live, or null to capture afresh. */
  adopt(attempt: number, kind: keyof ParkedMedia) {
    if (parked?.attempt !== attempt) return null;
    const stream = parked[kind];
    parked[kind] = null;
    return isLive(stream) ? stream : null;
  },
  /** The entry created for this meeting, if any. */
  forMeeting(meetingId: string) {
    return current?.status.kind === 'created' &&
      current.status.meetingId === meetingId
      ? current
      : null;
  },
  read,
};

export function useOptimisticMeeting() {
  return useSyncExternalStore(subscribe, read, () => null);
}
