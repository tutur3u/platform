'use client';

import {
  CircleAlert,
  Lock,
  RefreshCw,
  ShieldOff,
  Users,
} from '@tuturuuu/icons';
import { Alert, AlertDescription, AlertTitle } from '@tuturuuu/ui/alert';
import { Button } from '@tuturuuu/ui/button';
import { useTranslations } from 'next-intl';
import { MiraWorkspaceOff } from '../live-assistant/mira-workspace-off';

/** Mirrors `MeetTranscriptUnavailableReason` from the state response. */
type UnavailableReason = 'disabled' | 'workspace' | 'audience' | 'error';

export type MeetingAiBlock =
  | { kind: 'load_failed' }
  | { kind: 'not_configured' }
  | { kind: 'off'; reason: UnavailableReason };

const icons: Record<UnavailableReason, typeof Lock> = {
  disabled: ShieldOff,
  workspace: Lock,
  audience: Users,
  error: CircleAlert,
};

/**
 * Why the transcript and notes cannot run, and who can change it. Retry is
 * offered only where repeating the request can help.
 */
export function MeetingAiUnavailable({
  block,
  onRetry,
  wsId,
  retrying = false,
}: {
  block: MeetingAiBlock;
  wsId?: string;
  onRetry?: () => void;
  retrying?: boolean;
}) {
  const t = useTranslations('meet.ai');
  const reason =
    block.kind === 'off'
      ? block.reason
      : block.kind === 'load_failed'
        ? 'error'
        : 'disabled';
  const Icon = icons[reason];
  const [title, body] =
    block.kind === 'load_failed'
      ? [t('load_failed_title'), t('load_failed')]
      : block.kind === 'not_configured'
        ? [t('off_title'), t('not_configured')]
        : [
            t('off_title'),
            {
              disabled: t('off_disabled'),
              workspace: t('off_workspace'),
              audience: t('off_audience'),
              error: t('off_error'),
            }[block.reason],
          ];
  const retryable = reason === 'error' && onRetry;
  return (
    <Alert
      variant={reason === 'error' ? 'destructive' : 'default'}
      role={reason === 'error' ? 'alert' : 'status'}
      // oxlint-disable-next-line shadcn/no-restyle -- pin-2c follow-up: design-preserving refactor
      className="bg-muted/40"
    >
      <Icon aria-hidden className="size-4" />
      <AlertTitle className="font-semibold text-sm leading-snug">
        {title}
      </AlertTitle>
      {/* oxlint-disable-next-line shadcn/no-restyle -- pin-2c follow-up: design-preserving refactor */}
      <AlertDescription className="text-muted-foreground">
        {reason === 'audience' && wsId ? (
          <MiraWorkspaceOff wsId={wsId} />
        ) : (
          <p>{body}</p>
        )}
        {retryable && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="mt-3"
            disabled={retrying}
            onClick={onRetry}
          >
            <RefreshCw
              aria-hidden
              className={`size-4 ${retrying ? 'motion-safe:animate-spin' : ''}`}
            />
            {t('try_again')}
          </Button>
        )}
      </AlertDescription>
    </Alert>
  );
}
