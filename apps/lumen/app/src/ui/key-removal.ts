import type { MessageKey } from './i18n/en';

/**
 * What Settings says after a key is removed. A removal the system keychain could
 * not confirm is reported, not shown as done.
 */
export function removalNotice(result: unknown): MessageKey | null {
  return (result as { keychainChecked?: unknown } | null)?.keychainChecked === false ? 'keys.removalPending' : null;
}

/** The same notice, for as long as any removal is not finished, so its remedy stays in view. */
export function pendingNotice(
  status: { keys: { pending: boolean }[]; providers?: { slots: { pending: boolean }[] }[] } | null
): MessageKey | null {
  const named = status?.providers?.some((provider) => provider.slots.some((slot) => slot.pending));
  return status?.keys.some((key) => key.pending) || named ? 'keys.removalPending' : null;
}
