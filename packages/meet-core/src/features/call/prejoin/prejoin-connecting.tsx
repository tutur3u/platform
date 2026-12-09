'use client';

import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import {
  usePrejoin,
  usePrejoinInfo,
  usePrejoinInstant,
  usePrejoinJoinIntent,
} from './prejoin-context';
import { PrejoinParticipantsPending } from './prejoin-participants';
import { PrejoinStage } from './prejoin-stage';
import { PrejoinTitlePending } from './prejoin-title';

/**
 * The pre-join layout while the device session and the call shell load. It is
 * the same stage the room shows next. The participants line shows its loading
 * placeholder only while the room is being reached (Join pressed, or a guest's
 * admission flow). Join stays available to members:
 * pressing it now keeps the request, shows it pending in the button, and the
 * room joins as soon as it can. A guest's admission flow joins on its own.
 * A load that can be retried shows its error inline, with Join as Retry.
 */
export function PrejoinConnecting({
  error,
}: {
  error?: { message: string; onRetry: () => void };
} = {}) {
  const t = useTranslations('meet.call');
  const router = useRouter();
  const capture = usePrejoin();
  const info = usePrejoinInfo();
  const joinIntent = usePrejoinJoinIntent();
  const instant = usePrejoinInstant();
  if (!capture || !info || !joinIntent) return null;
  // Members reach the room only after Join, so before it nothing can fill the
  // participants line; the row stays empty at its height so Join does not move.
  const roomPending = joinIntent.requested || info.guest;
  return (
    <PrejoinStage
      avatarUrl={info.avatarUrl}
      capture={capture}
      fields={
        <p className="text-sm">
          <span className="text-muted-foreground">{t('joining_as')} </span>
          <span className="break-words font-medium">{info.displayName}</span>
        </p>
      }
      back={{
        label: t('prejoin.back'),
        onClick: () => {
          joinIntent.cancel();
          capture.release();
          router.push(info.leaveHref);
        },
      }}
      name={info.displayName}
      onSubmit={error ? error.onRetry : joinIntent.request}
      phase={
        error
          ? { kind: 'error', label: t('join_retry'), message: error.message }
          : joinIntent.requested || info.guest
            ? { kind: 'connecting', label: t('join_now') }
            : { kind: 'ready', label: t('join_now') }
      }
      summary={
        error ? undefined : roomPending ? (
          <PrejoinParticipantsPending />
        ) : (
          <div aria-hidden="true" className="h-6" />
        )
      }
      title={info.meetingName}
      titleEditor={
        instant ? <PrejoinTitlePending title={info.meetingName} /> : undefined
      }
    />
  );
}
