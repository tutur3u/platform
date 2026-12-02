import { useRouter } from '@tanstack/react-router';
import { CallPreparation } from '@tuturuuu/meet-core/features/call/components/call-preparation';
import { JoinOutcome } from '@tuturuuu/meet-core/features/call/components/join-outcome';
import { optimisticMeetings } from '@tuturuuu/meet-core/features/call/prejoin/optimistic-meeting';
import { PendingRoomLobby } from '@tuturuuu/meet-core/features/call/prejoin/pending-room-lobby';
import { withAppBase } from '@tuturuuu/start-bridge/app-url';
import { NextIntlClientProvider } from 'next-intl';
import { useEffect } from 'react';
import { roomFeedbackMessages } from './room-feedback-messages';

const ROOM_PATH = /^\/(?:en\/|vi\/)?r\/([^/]+)\/?$/u;

export function isRoomPath(pathname: string) {
  return ROOM_PATH.test(pathname);
}

export function RoomRouteFeedback({
  pathname,
  state,
  onRetry,
}: {
  pathname: string;
  state: 'loading' | 'missing' | 'error';
  onRetry?: () => void;
}) {
  const locale = pathname.startsWith('/vi/') ? 'vi' : 'en';
  const router = useRouter();
  const preparing = (
    <NextIntlClientProvider
      locale={locale}
      timeZone="UTC"
      messages={roomFeedbackMessages[locale]}
    >
      <CallPreparation leaveHref="/" />
    </NextIntlClientProvider>
  );
  const code = pathname.match(ROOM_PATH)?.[1];
  const navigate = (href: string) =>
    void router.navigate({ href: withAppBase(href) });
  if (state === 'loading')
    return (
      <PendingRoomLobby code={code} fallback={preparing} navigate={navigate} />
    );
  const outcome = (
    <NextIntlClientProvider
      locale={locale}
      timeZone="UTC"
      messages={roomFeedbackMessages[locale]}
    >
      <EndOptimisticMeeting />
      <JoinOutcome reason={state} onRetry={onRetry} />
    </NextIntlClientProvider>
  );
  // A meeting started from the Meetings page keeps its stage, with Retry
  // inline, when its room fails to load. A missing room ends it.
  if (state === 'error' && onRetry)
    return (
      <PendingRoomLobby
        code={code}
        fallback={outcome}
        navigate={navigate}
        roomError={{ onRetry }}
      />
    );
  return outcome;
}

/**
 * A room that is missing, or failed to load with no stage to keep, ends a
 * meeting started from the Meetings page, so a Join pressed there does not
 * fire later.
 */
function EndOptimisticMeeting() {
  useEffect(() => {
    optimisticMeetings.clear();
  }, []);
  return null;
}

export function RoomRouteError({
  pathname,
  reset,
}: {
  pathname: string;
  reset: () => void;
}) {
  const router = useRouter();
  return (
    <RoomRouteFeedback
      pathname={pathname}
      state="error"
      onRetry={() => {
        void router.invalidate().then(reset, reset);
      }}
    />
  );
}
