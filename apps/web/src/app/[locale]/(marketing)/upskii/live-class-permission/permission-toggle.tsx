'use client';

import { Button } from '@tuturuuu/ui/button';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { setUpskiiLiveClassPermission } from './actions';

type Props = {
  granted: boolean;
  labels: {
    allow: string;
    failed: string;
    granted: string;
    notGranted: string;
    revoke: string;
  };
  linkId: string;
};

/**
 * Calls the consent action with plain values (no form submission), so the
 * request body stays a small `text/plain` payload, and keeps any failure,
 * including an edge block, on this page as a retryable message.
 */
export function LiveClassPermissionToggle({ granted, labels, linkId }: Props) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [failed, setFailed] = useState(false);

  function change() {
    setFailed(false);
    startTransition(async () => {
      try {
        const result = await setUpskiiLiveClassPermission(linkId, !granted);
        if (result.status === 'error') {
          setFailed(true);
          return;
        }
        router.refresh();
      } catch {
        setFailed(true);
      }
    });
  }

  return (
    <div className="grid gap-3">
      <p className="text-muted-foreground text-sm" role="status">
        {granted ? labels.granted : labels.notGranted}
      </p>
      <Button
        aria-busy={pending}
        className="w-fit"
        disabled={pending}
        onClick={change}
        type="button"
        variant={granted ? 'outline' : 'default'}
      >
        {granted ? labels.revoke : labels.allow}
      </Button>
      {failed && (
        <p className="text-dynamic-red text-sm" role="alert">
          {labels.failed}
        </p>
      )}
    </div>
  );
}
