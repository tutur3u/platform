/**
 * Why learners placed in a needs-tutoring group may be missing from the
 * queue. `none`: the policy names no such group, so membership places nobody.
 * `inactive`: a named group is archived or deleted, and the queue skips it.
 * `null` until the active groups are known, so a loading page shows nothing.
 */
export type SupportGroupHint = 'none' | 'inactive' | null;

export function supportGroupHint(
  supportGroupIds: readonly string[],
  activeGroupIds: Iterable<string> | null
): SupportGroupHint {
  if (!activeGroupIds) return null;
  if (supportGroupIds.length === 0) return 'none';
  const active = new Set(Array.from(activeGroupIds, (id) => id.toLowerCase()));
  return supportGroupIds.every((id) => active.has(id.toLowerCase()))
    ? null
    : 'inactive';
}
