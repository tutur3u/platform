'use client';
import { RefreshCw } from '@tuturuuu/icons';
import { Button, type ButtonProps } from '@tuturuuu/ui/button';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import {
  generateMissingNotes,
  type MissingNotesSession,
  missingNotesSessions,
  retryableNotesSessions,
} from './missing-notes';

const CLOCK_MS = 15_000;

/**
 * The one "Generate missing notes" action for a meeting. It stays hidden
 * when no ended session lacks notes, and is disabled while every missing
 * session is still inside its generation grace period.
 */
export function MissingNotesAction({
  sessions,
  busy,
  finish,
  onError,
  closedRoomHost,
  variant = 'outline',
  size = 'sm',
  className,
}: {
  sessions: readonly MissingNotesSession[];
  busy: boolean;
  finish: (sessionId: string) => Promise<unknown>;
  onError: (error: unknown) => void;
  /** The viewer's account when the room has closed; see missingNotesSessions. */
  closedRoomHost?: string;
  variant?: ButtonProps['variant'];
  size?: ButtonProps['size'];
  className?: string;
}) {
  const t = useTranslations('meet.ai');
  const [now, setNow] = useState(Date.now);
  const missing = missingNotesSessions(sessions, closedRoomHost).length > 0;
  useEffect(() => {
    if (!missing) return;
    // A clock tick re-enables the action once a stalled run's grace ends.
    const timer = setInterval(() => setNow(Date.now()), CLOCK_MS);
    return () => clearInterval(timer);
  }, [missing]);
  if (!missing) return null;
  const ready =
    retryableNotesSessions(sessions, now, closedRoomHost).length > 0;
  return (
    <Button
      size={size}
      variant={variant}
      className={className}
      disabled={busy || !ready}
      onClick={() =>
        void generateMissingNotes(
          sessions,
          Date.now(),
          finish,
          closedRoomHost
        ).catch(onError)
      }
    >
      <RefreshCw aria-hidden className="size-4" />
      {t('retry_notes')}
    </Button>
  );
}
