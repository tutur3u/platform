'use client';

import { RotateCw } from '@tuturuuu/icons';
import type { BoardSyncVerificationState } from '@tuturuuu/tasks-ui/hooks/useBoardRealtime';
import { Button } from '@tuturuuu/ui/button';
import {
  RealtimeVerificationChallenge,
  useRealtimeVerificationAvailable,
} from '@tuturuuu/ui/custom/realtime-verification';
import { useTranslations } from 'next-intl';
import { useOptionalTaskDialogContext } from '../providers/task-dialog-provider';

/**
 * The board's way out of paused live sync: the same check the task dialog
 * offers, or Reload when the check cannot load or could not be confirmed.
 * Hidden while an open task syncs live, since that dialog shows its own, and
 * one solved check resumes every channel on the page.
 */
export function BoardSyncVerification({
  state,
  onVerify,
}: {
  state: NonNullable<BoardSyncVerificationState>;
  onVerify: (turnstileToken: string) => void;
}) {
  const t = useTranslations('ws-task-boards.dialog');
  const canVerify = useRealtimeVerificationAvailable();
  const dialog = useOptionalTaskDialogContext()?.state;
  if (dialog?.isOpen && dialog.realtimeEnabled) return null;

  const showCheck = state === 'required' && canVerify;
  return (
    <div
      data-testid="board-sync-verification"
      role="status"
      className="fixed right-4 bottom-20 z-40 flex max-w-sm flex-wrap items-center gap-2 rounded-lg border bg-background/95 px-3 py-2 shadow-lg backdrop-blur-sm max-sm:left-4"
    >
      <p className="text-muted-foreground text-xs">
        {t(
          showCheck
            ? 'sync_blocked_description'
            : state === 'unresolved'
              ? 'sync_verification_unconfirmed'
              : 'sync_verification_unavailable'
        )}
      </p>
      {showCheck ? (
        <div className="basis-full">
          <RealtimeVerificationChallenge onToken={onVerify} />
        </div>
      ) : (
        <Button
          type="button"
          variant="outline"
          size="xs"
          onClick={() => window.location.reload()}
        >
          <RotateCw />
          {t('reload_page')}
        </Button>
      )}
    </div>
  );
}
