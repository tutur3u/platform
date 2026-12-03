/** Clients send a server-observed WebSocket keepalive every 60 seconds. */
export const CONSENT_CONNECTION_LEASE_MS = 90_000;

export function consentConnectionDeadline(
  connectedAt: number,
  heartbeat: Date | null | undefined,
  now: number
) {
  const heartbeatAt = heartbeat?.getTime() ?? 0;
  // A future observation is ignored. Treating it as "now" would renew the lease.
  const observedAt = Math.max(
    Number.isFinite(connectedAt) && connectedAt <= now ? connectedAt : 0,
    Number.isFinite(heartbeatAt) && heartbeatAt <= now ? heartbeatAt : 0
  );
  return observedAt > 0 && now - observedAt < CONSENT_CONNECTION_LEASE_MS
    ? observedAt + CONSENT_CONNECTION_LEASE_MS
    : undefined;
}

/**
 * A heartbeat ahead of the Worker clock, which stays frozen during a request,
 * shows the socket is live. It counts the participant as a member of the
 * room's consent set but never sets or extends a lease deadline.
 */
export function consentHeartbeatAhead(
  heartbeat: Date | null | undefined,
  now: number
) {
  const heartbeatAt = heartbeat?.getTime();
  return (
    heartbeatAt !== undefined &&
    Number.isFinite(heartbeatAt) &&
    heartbeatAt > now
  );
}
