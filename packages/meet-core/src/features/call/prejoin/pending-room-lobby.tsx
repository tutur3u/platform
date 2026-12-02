'use client';

import { NextIntlClientProvider } from 'next-intl';
import { type ReactNode, useEffect, useLayoutEffect } from 'react';
import { OptimisticMeetingLobby } from './optimistic-meeting-lobby';
import { optimisticMeetings, useOptimisticMeeting } from './optimistic-meeting';

/**
 * A room route's loading screen. A meeting just started from the Meetings
 * page keeps its pre-join stage, with the messages that page already had,
 * while the room loads; any other visit shows `fallback`. When the room fails
 * to load, the same stage offers Retry inline.
 */
export function PendingRoomLobby({
  code,
  fallback,
  navigate,
  roomError,
}: {
  code: string | undefined;
  fallback: ReactNode;
  navigate: (href: string) => void;
  roomError?: { onRetry: () => void };
}) {
  const entry = useOptimisticMeeting();
  const matched =
    !!code &&
    entry?.status.kind === 'created' &&
    entry.status.code === code &&
    !!entry.intl;
  // A Join pressed before the room failed to load waits for a new press.
  const failedAttempt = matched && roomError ? entry.attempt : null;
  useEffect(() => {
    if (failedAttempt !== null)
      optimisticMeetings.update(failedAttempt, { joinRequested: false });
  }, [failedAttempt]);
  // Browser navigation away before the room takes over ends the attempt, so
  // a later visit to the room cannot pick up its Join. Layout cleanup runs
  // before the stage parks its preview, which then stops instead.
  const attempt = matched ? entry.attempt : null;
  useLayoutEffect(() => {
    if (attempt === null || !code) return;
    return () => {
      if (!window.location.pathname.endsWith(`/r/${code}`))
        optimisticMeetings.clear(attempt);
    };
  }, [attempt, code]);
  if (!matched || !entry.intl) return fallback;
  return (
    <NextIntlClientProvider
      locale={entry.intl.locale}
      messages={entry.intl.messages}
      timeZone="UTC"
    >
      <OptimisticMeetingLobby
        entry={entry}
        onBack={() => {
          optimisticMeetings.clear(entry.attempt);
          navigate(entry.leaveHref);
        }}
        onRetry={() => navigate(`/r/${code}?native=0`)}
        roomError={roomError}
      />
    </NextIntlClientProvider>
  );
}
