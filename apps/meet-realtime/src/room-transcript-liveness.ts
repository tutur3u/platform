/** Clients send a server-observed WebSocket keepalive every 60 seconds. */
export const CONSENT_CONNECTION_LEASE_MS = 90_000;

export function consentConnectionDeadline(
  connectedAt: number,
  heartbeat: Date | null | undefined,
  now: number
) {
  const observedAt = Math.max(
    Number.isFinite(connectedAt) ? connectedAt : 0,
    heartbeat?.getTime() ?? 0
  );
  return observedAt > 0 &&
    Number.isFinite(observedAt) &&
    observedAt <= now &&
    now - observedAt < CONSENT_CONNECTION_LEASE_MS
    ? observedAt + CONSENT_CONNECTION_LEASE_MS
    : undefined;
}
