import { toast } from '@tuturuuu/ui/sonner';

const NOTICE_MS = 10_000;

/**
 * Says that a session may still be open. Resolves once the notice is gone, so
 * the caller can open the next page without taking the notice away.
 */
export function showSessionEndNotice(message: string) {
  return new Promise<void>((resolve) => {
    toast.warning(message, {
      duration: NOTICE_MS,
      onAutoClose: () => resolve(),
      onDismiss: () => resolve(),
    });
  });
}
