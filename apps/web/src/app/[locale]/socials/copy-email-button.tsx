'use client';

import { Check, Copy } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import { toast } from '@tuturuuu/ui/sonner';
import { useRef, useState } from 'react';

type CopyState = { status: 'idle' } | { status: 'copied' };

const COPIED_RESET_MS = 2000;

export function CopyEmailButton({
  email,
  labels,
}: {
  email: string;
  labels: { copy: string; copied: string; failed: string };
}) {
  const [state, setState] = useState<CopyState>({ status: 'idle' });
  const resetTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(email);
    } catch {
      toast.error(labels.failed);
      return;
    }

    toast.success(labels.copied);
    setState({ status: 'copied' });
    if (resetTimer.current) clearTimeout(resetTimer.current);
    resetTimer.current = setTimeout(
      () => setState({ status: 'idle' }),
      COPIED_RESET_MS
    );
  };

  return (
    <Button
      aria-label={state.status === 'copied' ? labels.copied : labels.copy}
      onClick={copy}
      size="icon"
      title={labels.copy}
      type="button"
      variant="outline"
    >
      {state.status === 'copied' ? (
        <Check className="text-success" />
      ) : (
        <Copy />
      )}
    </Button>
  );
}
