import { toast } from '@tuturuuu/ui/sonner';
import { api, ApiError } from '../api';
import type { useI18n } from '../i18n';

type Say = ReturnType<typeof useI18n>['t'];

/** Asks in a message that stays until it is answered. */
const ask = (t: Say) => new Promise<boolean>((answer) => {
  toast.warning(t('restore.hidden'), {
    duration: Infinity, onDismiss: () => answer(false),
    action: { label: t('restore.anyway'), onClick: () => answer(true) },
    cancel: { label: t('app.cancel'), onClick: () => answer(false) },
  });
});

/** The person said no. Pressing Undo closed the notice that offered it, so that notice has to come back. */
export const kept = (error: unknown) => error instanceof ApiError && error.code === 'restore_kept';

/**
 * Undo, and going back to an older version. An older text that holds "[redacted]" where today's has another value
 * is put back after the person said yes.
 */
export async function putBack<T>(t: Say, path: string, body?: unknown, sure: (t: Say) => Promise<boolean> = ask): Promise<T> {
  try { return await api<T>(path, { method: 'POST', body }); } catch (error) {
    if (!(error instanceof ApiError) || error.code !== 'restore_hidden') throw error;
    if (!await sure(t)) throw new ApiError('restore_kept');
    return api<T>(`${path}?hidden=yes`, { method: 'POST', body });
  }
}

/** The same for what goes back in several requests. All of it is looked at first, so that a no leaves everything as it is. */
export async function putAllBack<T>(t: Say, path: string, parts: readonly unknown[], sure: (t: Say) => Promise<boolean> = ask): Promise<T[]> {
  let asks = false;
  for (const body of parts) if (!asks) ({ asks } = await api<{ asks: boolean }>(`${path}/look`, { method: 'POST', body }));
  if (asks && !await sure(t)) throw new ApiError('restore_kept');
  const done: T[] = [];
  for (const body of parts) done.push(await api<T>(asks ? `${path}?hidden=yes` : path, { method: 'POST', body }));
  return done;
}
