'use client';

import { Check, Copy } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import { toast } from '@tuturuuu/ui/sonner';
import { useLayoutEffect, useRef, useState } from 'react';

type CopyState = { status: 'idle' } | { status: 'copied' };

const COPIED_RESET_MS = 2000;

/** Selects the visible address so a person can copy it with the keyboard. */
function selectVisibleText(targetId: string) {
  const target = document.getElementById(targetId);
  const selection = window.getSelection();
  if (!target || !selection) return false;
  selection.selectAllChildren(target);
  return true;
}

export function CopyEmailButton({
  email,
  targetId,
  labels,
}: {
  email: string;
  /** Element that shows the address, selected when the clipboard is unavailable. */
  targetId: string;
  labels: { copy: string; copied: string; selected: string };
}) {
  const [state, setState] = useState<CopyState>({ status: 'idle' });
  const resetTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const unmounted = useRef(false);

  // Cleanup only: once the button unmounts, a clipboard write that settles
  // later must not toast or schedule a reset, and a pending reset is cleared.
  // A layout effect cleans up in the same commit that removes the button, so
  // a write settling right after a transition removes it is still ignored.
  useLayoutEffect(() => {
    unmounted.current = false;
    return () => {
      unmounted.current = true;
      if (resetTimer.current) clearTimeout(resetTimer.current);
      resetTimer.current = null;
    };
  }, []);

  const copy = async () => {
    try {
      if (!navigator.clipboard) throw new Error('Clipboard API unavailable');
      await navigator.clipboard.writeText(email);
    } catch {
      if (!unmounted.current && selectVisibleText(targetId))
        toast.info(labels.selected);
      return;
    }

    if (unmounted.current) return;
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
