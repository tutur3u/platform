// Stands in for the server action: ?outcome=error|stale|reject, else updated.
const outcome = new URLSearchParams(location.search).get('outcome');

export async function setUpskiiLiveClassPermission(
  _linkId: string,
  granted: boolean
) {
  await new Promise((resolve) => setTimeout(resolve, 300));
  if (outcome === 'reject') throw new Error('blocked');
  if (outcome === 'error') return { status: 'error' as const };
  if (outcome === 'stale') return { status: 'stale' as const };
  return { status: 'updated' as const, granted };
}
