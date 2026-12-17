import { SessionNotice } from '@tuturuuu/ui/custom/status-page';
import { useEffect, useState } from 'react';
import { SESSION_EXPIRED_EVENT, signInInNewTab } from './session-expired';

/**
 * Shown when a revalidation of the page on screen met an ended sign-in
 * session. The page stays, with anything typed in it; "Sign in again" opens a
 * new tab, so nothing here reloads by itself.
 */
export function BridgeSessionNotice() {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const show = () => setOpen(true);
    window.addEventListener(SESSION_EXPIRED_EVENT, show);
    return () => window.removeEventListener(SESSION_EXPIRED_EVENT, show);
  }, []);
  if (!open) return null;
  return (
    <SessionNotice
      locale={document.documentElement.lang}
      onSignIn={signInInNewTab}
      onDismiss={() => setOpen(false)}
    />
  );
}
