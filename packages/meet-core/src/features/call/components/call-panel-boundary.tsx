'use client';

import { CircleAlert, RefreshCw } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import { Empty } from '@tuturuuu/ui/empty';
import { isClientChunkLoadError } from '@tuturuuu/utils/client-chunk-load';
import { useTranslations } from 'next-intl';
import { Component, type ErrorInfo, type ReactNode, useState } from 'react';

const reportedSharedErrors = new WeakSet<object>();

/**
 * Catches a render failure in one part of the call and shows `fallback` in
 * its place. Without it the error reaches the room route's boundary, which
 * replaces the whole live call with the "Unable to connect" screen.
 */
export class RenderBoundary extends Component<
  {
    children: ReactNode;
    fallback: (error: unknown) => ReactNode;
    sharedError?: boolean;
  },
  { error: unknown; failed: boolean }
> {
  override state = { error: null as unknown, failed: false };

  private loggedError = false;

  static getDerivedStateFromError(error: unknown) {
    return { error, failed: true };
  }

  override componentDidCatch(error: unknown, info: ErrorInfo) {
    if (this.loggedError) return;
    this.loggedError = true;
    // Multiple messages can observe the same rejected renderer load.
    if (this.props.sharedError && error instanceof Error) {
      if (reportedSharedErrors.has(error)) return;
      reportedSharedErrors.add(error);
    }
    console.error('Meet call panel failed to render', error, info);
  }

  override render() {
    return this.state.failed
      ? this.props.fallback(this.state.error)
      : this.props.children;
  }
}

export function CallPanelError({
  onRetry,
  reload = false,
}: {
  onRetry: () => void;
  reload?: boolean;
}) {
  const t = useTranslations('meet.call');
  return (
    <div
      role="alert"
      className="flex h-full min-h-0 flex-1 flex-col justify-center"
    >
      <Empty
        compact
        icon={CircleAlert}
        title={reload ? t('panel_reload_title') : t('panel_error_title')}
        action={
          <Button variant="outline" size="sm" onClick={onRetry}>
            <RefreshCw aria-hidden className="size-4" />
            {reload ? t('panel_reload_action') : t('panel_error_retry')}
          </Button>
        }
      />
    </div>
  );
}

/**
 * Keeps a panel failure (chat, people, notes or an activity) inside that
 * panel with an inline retry, so the call and its media stay connected.
 */
export function CallPanelBoundary({
  children,
  reloadOnChunkFailure = false,
}: {
  children: ReactNode;
  reloadOnChunkFailure?: boolean;
}) {
  const [attempt, setAttempt] = useState(0);
  return (
    <RenderBoundary
      key={attempt}
      fallback={(error) =>
        reloadOnChunkFailure && isClientChunkLoadError(error) ? (
          <CallPanelError reload onRetry={() => window.location.reload()} />
        ) : (
          <CallPanelError onRetry={() => setAttempt((value) => value + 1)} />
        )
      }
    >
      {children}
    </RenderBoundary>
  );
}
