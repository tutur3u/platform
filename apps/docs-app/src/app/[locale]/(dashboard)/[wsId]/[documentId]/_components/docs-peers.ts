/**
 * Names of the other clients in a Docs room that publish a `user`; a peer
 * without a name gets `fallback`.
 */
export function peerNames(
  states: Map<number, Record<string, unknown>>,
  selfId: number,
  fallback: string
) {
  const names: string[] = [];
  for (const [clientId, state] of states) {
    if (clientId === selfId) continue;
    const user = state?.user;
    if (!user || typeof user !== 'object') continue;
    const name = (user as { name?: unknown }).name;
    names.push(
      typeof name === 'string' && name.trim() ? name.trim() : fallback
    );
  }
  return names;
}
