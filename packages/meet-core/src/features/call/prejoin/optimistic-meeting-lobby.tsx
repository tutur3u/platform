'use client';

import { Dialog, DialogContent, DialogTitle } from '@tuturuuu/ui/dialog';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useEffect, useLayoutEffect, useRef } from 'react';
import {
  type OptimisticMeeting,
  optimisticMeetings,
} from './optimistic-meeting';
import { PrejoinParticipantsPending } from './prejoin-participants';
import { type PrejoinPhase, PrejoinStage } from './prejoin-stage';
import {
  PrejoinTitle,
  useMeetingTitle,
  useMeetingTitleFailure,
} from './prejoin-title';
import { usePrejoinCapture } from './use-prejoin-capture';

/**
 * The room's pre-join stage for a meeting that is still being created or
 * whose room page is still rendering. Everything known on this device shows
 * at once (title, name, avatar, the local preview) and the title can already
 * be changed; only the participant line waits. Join records the request, and the room joins as soon as it can.
 * `overlay` covers the Meetings page, as a full-screen dialog, until the room
 * route takes over.
 */
export function OptimisticMeetingLobby({
  entry,
  onBack,
  onRetry,
  overlay = false,
  returnFocusTo,
  roomError,
}: {
  entry: OptimisticMeeting;
  onBack: () => void;
  onRetry: () => void;
  overlay?: boolean;
  /** The control that opened the overlay; it has no dialog trigger. */
  returnFocusTo?: () => HTMLElement | null;
  /** The created room failed to load; Join becomes an inline Retry. */
  roomError?: { onRetry: () => void };
}) {
  const t = useTranslations('meet.call');
  const meetingsT = useTranslations('meet.meetings');
  const sessionT = useTranslations('meet.collaboration');
  const router = useRouter();
  const { attempt } = entry;
  const title = useMeetingTitle(entry.title);
  useMeetingTitleFailure(entry.title);
  const capture = usePrejoinCapture(entry.media, (kind) =>
    optimisticMeetings.adopt(attempt, kind)
  );
  const latestCapture = useRef(capture);
  useLayoutEffect(() => {
    latestCapture.current = capture;
  });
  // The next stage of a created meeting adopts the live preview. Layout
  // cleanup runs before the capture's own effects stop the streams.
  useLayoutEffect(
    () => () => {
      const current = optimisticMeetings.read();
      if (current?.attempt === attempt && current.status.kind === 'created')
        optimisticMeetings.park(attempt, latestCapture.current.park());
    },
    [attempt]
  );
  const {
    audioEnabled,
    videoEnabled,
    audioDeviceId,
    videoDeviceId,
    outputDeviceId,
    micError,
  } = capture;
  // The room's preview starts from the same choices when it takes over.
  useEffect(() => {
    optimisticMeetings.update(attempt, {
      media: {
        audioEnabled,
        videoEnabled,
        audioDeviceId,
        videoDeviceId,
        outputDeviceId,
        micBlocked: micError !== null,
      },
    });
  }, [
    attempt,
    micError,
    audioEnabled,
    videoEnabled,
    audioDeviceId,
    videoDeviceId,
    outputDeviceId,
  ]);

  const back = () => {
    entry.title.commit();
    capture.release();
    onBack();
  };
  const failed = entry.status.kind === 'failed';
  // Retrying cannot fix an expired session; signing in again can.
  const signedOut = entry.status.kind === 'failed' && !!entry.status.signedOut;
  const signIn = () => {
    back();
    router.push(`/login?next=${encodeURIComponent(entry.leaveHref)}`);
  };
  const phase: PrejoinPhase = signedOut
    ? {
        kind: 'error',
        label: t('startup_sign_in_action'),
        message: sessionT('unavailable_sign_in'),
      }
    : failed
      ? {
          kind: 'error',
          label: t('join_retry'),
          message: meetingsT('create_failed'),
        }
      : roomError
        ? {
            kind: 'error',
            label: t('join_retry'),
            message: t('startup_unavailable'),
          }
        : entry.joinRequested
          ? { kind: 'connecting', label: t('join_now') }
          : { kind: 'ready', label: t('join_now') };

  const stage = (
    <PrejoinStage
      avatarUrl={entry.avatarUrl}
      back={{ label: t('prejoin.back'), onClick: back }}
      capture={capture}
      fields={
        <p className="text-sm">
          <span className="text-muted-foreground">{t('joining_as')} </span>
          <span className="break-words font-medium">{entry.displayName}</span>
        </p>
      }
      name={entry.displayName}
      onSubmit={() =>
        signedOut
          ? signIn()
          : failed
            ? onRetry()
            : roomError
              ? roomError.onRetry()
              : optimisticMeetings.update(attempt, { joinRequested: true })
      }
      phase={phase}
      summary={failed || roomError ? undefined : <PrejoinParticipantsPending />}
      title={title}
      titleEditor={<PrejoinTitle control={entry.title} />}
    />
  );
  if (!overlay) return stage;
  // A modal dialog keeps focus inside the stage, closes on Escape like Back,
  // and returns focus to New meeting.
  return (
    <Dialog open onOpenChange={(open) => !open && back()}>
      <DialogContent
        aria-describedby={undefined}
        className="block overflow-y-auto"
        data-testid="optimistic-meeting-lobby"
        onCloseAutoFocus={(event) => {
          // The room's stage took over a title still being typed.
          if (entry.title.read().edit) {
            event.preventDefault();
            return;
          }
          const target = returnFocusTo?.();
          if (!target) return;
          event.preventDefault();
          target.focus();
        }}
        onEscapeKeyDown={(event) => {
          // Escape first drops typed title text; pressed again, it goes back.
          const { title: confirmed, edit } = entry.title.read();
          if (edit && edit.text !== confirmed) event.preventDefault();
        }}
        presentation="fullscreen"
        showCloseButton={false}
      >
        <DialogTitle className="sr-only">{title}</DialogTitle>
        {stage}
      </DialogContent>
    </Dialog>
  );
}
