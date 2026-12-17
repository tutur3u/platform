'use client';

import {
  createWorkspaceMeeting,
  InternalApiError,
} from '@tuturuuu/internal-api';
import { usePathname, useRouter } from 'next/navigation';
import { useLocale, useMessages } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { encodeRoomCode } from '../lib/room-code';
import {
  optimisticMeetings,
  useOptimisticMeeting,
} from '../prejoin/optimistic-meeting';
import type { MeetingTitleControl } from '../prejoin/meeting-title-control';
import { useMeetingTitleFailure } from '../prejoin/prejoin-title';
import { preloadCallShell } from './device-session-gate';

type CreatedMeeting = { meeting: { id: string } };

/**
 * New meeting with the pre-join stage shown at once: the stage covers the
 * Meetings page while the meeting is created behind it, then the room route
 * takes over. Returns the attempt this page started (never one left over)
 * and its Back and Retry actions.
 */
export function useInstantMeeting({
  identity,
  onCreated,
  title,
  wsId,
}: {
  identity: { displayName: string; avatarUrl?: string } | undefined;
  onCreated: () => void;
  title: string;
  wsId: string;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const locale = useLocale();
  const messages = useMessages();
  const entry = useOptimisticMeeting();
  const [ownAttempt, setOwnAttempt] = useState<number | null>(null);
  const ownAttemptRef = useRef<number | null>(null);
  // After Back the stage is gone, and its title may still be saving.
  const [ownTitle, setOwnTitle] = useState<MeetingTitleControl | null>(null);
  useMeetingTitleFailure(ownTitle);
  // Leaving the page ends an attempt that has no room yet, so a late reply
  // cannot pull the person back into a meeting.
  useEffect(
    () => () => {
      const current = optimisticMeetings.read();
      if (
        current &&
        current.attempt === ownAttemptRef.current &&
        current.status.kind !== 'created'
      )
        optimisticMeetings.clear(current.attempt);
    },
    []
  );

  const own = entry && entry.attempt === ownAttempt ? entry : null;
  // Browser navigation away from the Meetings page or the new room, or back
  // from the room, ends the attempt, so the stage never covers another page.
  const roomSeen = useRef<number | null>(null);
  useEffect(() => {
    if (!own || pathname == null) return;
    const room =
      own.status.kind === 'created' ? `/r/${own.status.code}` : undefined;
    if (room && pathname.endsWith(room)) {
      roomSeen.current = own.attempt;
      return;
    }
    if (pathname === own.leaveHref && roomSeen.current !== own.attempt) return;
    optimisticMeetings.clear(own.attempt);
  }, [own, pathname]);

  const create = async (attempt: number, control: MeetingTitleControl) => {
    optimisticMeetings.update(attempt, { status: { kind: 'creating' } });
    const name = control.read().title;
    try {
      const response = await createWorkspaceMeeting<CreatedMeeting>(wsId, {
        name,
        time: new Date().toISOString(),
      });
      onCreated();
      // Also after Back, so the listed meeting gets a title confirmed meanwhile.
      control.attach(response.meeting.id, name);
      // Back was pressed meanwhile: the meeting stays listed, nothing opens.
      if (optimisticMeetings.read()?.attempt !== attempt) return;
      const code = encodeRoomCode(response.meeting.id);
      optimisticMeetings.update(attempt, {
        status: { kind: 'created', meetingId: response.meeting.id, code },
      });
      // Started in this browser, so it stays here; on a phone, the room's
      // offer to open the app would cover the stage.
      router.push(`/r/${code}?native=0`);
    } catch (error) {
      // A Join pressed before the failure does not carry over to a retry.
      optimisticMeetings.update(attempt, {
        status: {
          kind: 'failed',
          signedOut: error instanceof InternalApiError && error.status === 401,
        },
        joinRequested: false,
      });
    }
  };

  return {
    enabled: identity !== undefined && pathname != null,
    entry: own,
    preload: preloadCallShell,
    start: () => {
      if (!identity || pathname == null) return;
      preloadCallShell();
      const attempt = optimisticMeetings.begin({
        title,
        displayName: identity.displayName,
        avatarUrl: identity.avatarUrl,
        leaveHref: pathname,
        intl: { locale, messages },
      });
      ownAttemptRef.current = attempt;
      setOwnAttempt(attempt);
      const control = optimisticMeetings.read()?.title;
      if (!control) return;
      setOwnTitle(control);
      // The meetings list shows each title saved from the stage.
      control.onSaved(onCreated);
      void create(attempt, control);
    },
    back: () => {
      if (!own) return;
      const opening = own.status.kind === 'created';
      optimisticMeetings.clear(own.attempt);
      // Supersede the room navigation already under way; the current path may
      // already be the room's.
      if (opening) router.push(own.leaveHref);
    },
    retry: () => {
      if (own) void create(own.attempt, own.title);
    },
  };
}
