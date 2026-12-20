export const PAGE_MUTATED = 'tuturuuu:bridge-page-mutated';
export const PERMISSIONS_CHANGED = 'tuturuuu:permissions-changed';

/** For mutations outside the bridge transport, including permission feeds. */
export function invalidateBridgePages(
  reason: 'mutation' | 'permissions' = 'mutation'
) {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(
      new Event(reason === 'permissions' ? PERMISSIONS_CHANGED : PAGE_MUTATED)
    );
  }
}
