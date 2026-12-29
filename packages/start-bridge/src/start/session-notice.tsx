import { Alert, AlertDescription } from '@tuturuuu/ui/alert';
import { Button } from '@tuturuuu/ui/button';
import {
  type LogoutRecovery,
  onLogoutRecovery,
} from '@tuturuuu/utils/session-events';
import { SessionNotice } from '@tuturuuu/ui/custom/status-page';
import { useEffect, useState } from 'react';
import { SESSION_EXPIRED_EVENT, signInInNewTab } from './session-expired';

/**
 * Shown when a revalidation of the page on screen met an ended sign-in
 * session. The page stays, with anything typed in it; "Sign in again" opens a
 * new tab, so nothing here reloads by itself.
 */
export function BridgeSessionNotice() {
  const [recovery, setRecovery] = useState<LogoutRecovery>();
  const [confirming, setConfirming] = useState(false);
  const [pending, setPending] = useState(false);
  useEffect(
    () =>
      onLogoutRecovery((next) => {
        setConfirming(false);
        setRecovery(next);
      }),
    []
  );
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const show = () => setOpen(true);
    window.addEventListener(SESSION_EXPIRED_EVENT, show);
    return () => window.removeEventListener(SESSION_EXPIRED_EVENT, show);
  }, []);
  if (recovery) {
    return (
      <div className="fixed inset-x-4 top-4 z-[2147483000] mx-auto max-w-lg shadow-lg">
        <Alert>
          <AlertDescription>
            {confirming ? recovery.confirmation : recovery.message}
          </AlertDescription>
          {confirming && (
            <Button
              type="button"
              disabled={pending}
              onClick={() => setConfirming(false)}
            >
              {recovery.cancelLabel}
            </Button>
          )}
          <Button
            type="button"
            disabled={pending}
            onClick={async () => {
              if (!confirming) {
                setConfirming(true);
                return;
              }
              setPending(true);
              try {
                await recovery.retry();
                setRecovery(undefined);
                setOpen(false);
              } catch {
                // Leave the warning and retry action available.
              } finally {
                setConfirming(false);
                setPending(false);
              }
            }}
          >
            {pending
              ? recovery.pendingLabel
              : confirming
                ? recovery.confirmLabel
                : recovery.retryLabel}
          </Button>
        </Alert>
      </div>
    );
  }
  if (!open) return null;
  return (
    <SessionNotice
      locale={document.documentElement.lang}
      onSignIn={signInInNewTab}
      onDismiss={() => setOpen(false)}
    />
  );
}
