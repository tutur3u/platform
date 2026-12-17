import { toast } from '@tuturuuu/ui/sonner';

/** How long Archive and Delete wait for an Undo before they are saved. */
export const MAIL_UNDO_MS = 5000;

/**
 * `save` after the wait or when the reader moves on, `leave` when the page is
 * being hidden or closed, and `undo` when nothing must be written.
 */
export type MailHoldOutcome = 'leave' | 'save' | 'undo';

/** Rejects a held action that the reader undid, so its row is put back. */
export class MailActionUndone extends Error {}

/** Resolves `left` once the page is being hidden or closed. */
export function watchPageLeave() {
  let stop = () => {};
  const left = new Promise<void>((resolve) => {
    const onLeave = () => resolve();
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') resolve();
    };
    window.addEventListener('pagehide', onLeave);
    document.addEventListener('visibilitychange', onVisibility);
    stop = () => {
      window.removeEventListener('pagehide', onLeave);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  });
  return { left, stop };
}

let current:
  | { settle: (outcome: MailHoldOutcome) => void; threadId: string }
  | undefined;

/** Saves the held action now. Nothing happens when no action is held. */
export function saveHeldMailAction(outcome: 'leave' | 'save' = 'save') {
  current?.settle(outcome);
}

export function isMailActionHeld(threadId: string | null) {
  return current !== undefined && current.threadId === threadId;
}

/**
 * Shows the Undo notice and waits. One action is held at a time: the next one
 * saves the one before it. A tab that closes or goes to the background saves
 * the action instead of losing it.
 */
export function holdMailAction({
  message,
  threadId,
  undoLabel,
}: {
  message: string;
  threadId: string;
  undoLabel: string;
}): Promise<{ outcome: MailHoldOutcome; since: number }> {
  saveHeldMailAction();
  const since = Date.now();
  return new Promise((resolve) => {
    const page = watchPageLeave();
    const entry = { settle, threadId };
    const timer = setTimeout(() => settle('save'), MAIL_UNDO_MS);
    let notice: ReturnType<typeof toast.success> | undefined;

    function settle(outcome: MailHoldOutcome) {
      if (current !== entry) return;
      current = undefined;
      clearTimeout(timer);
      page.stop();
      resolve({ outcome, since });
      if (notice !== undefined) toast.dismiss(notice);
    }

    current = entry;
    void page.left.then(() => settle('leave'));
    notice = toast.success(message, {
      action: { label: undoLabel, onClick: () => settle('undo') },
      duration: Number.POSITIVE_INFINITY,
      onDismiss: () => settle('save'),
    });
  });
}
