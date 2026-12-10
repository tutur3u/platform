import type { RealtimeJoin } from './schema';

export interface IssuedTicket {
  /** The socket endpoint, without the token. */
  url: URL;
  token: string;
  role: 'editor' | 'viewer';
}

/**
 * Checks a ticket response before anything trusts it. The join adapter types
 * the response without validating it at runtime, so a successful response
 * with a missing token or an unusable endpoint must fail here: before it can
 * settle the step-up challenge for parked channels, and before a socket opens.
 */
export function parseIssuedTicket(ticket: RealtimeJoin): IssuedTicket {
  const { endpoint, token, role } = (
    ticket && typeof ticket === 'object' ? ticket : {}
  ) as Partial<Record<keyof RealtimeJoin, unknown>>;
  if (typeof token !== 'string' || token.length === 0)
    throw new Error('Invalid realtime ticket');
  const url = parseEndpoint(endpoint);
  if (!['wss:', 'ws:'].includes(url.protocol))
    throw new Error('Invalid realtime endpoint');
  if (
    url.protocol === 'ws:' &&
    !['127.0.0.1', 'localhost'].includes(url.hostname)
  )
    throw new Error('Insecure realtime endpoint');
  return {
    url,
    token,
    role: (role as RealtimeJoin['role']) ?? 'editor',
  };
}

function parseEndpoint(endpoint: unknown) {
  if (typeof endpoint === 'string') {
    try {
      return new URL(endpoint);
    } catch {
      // Reported below as an unusable endpoint.
    }
  }
  throw new Error('Invalid realtime endpoint');
}
