import type { MediaDiagnostics } from '../../lib/media-diagnostics';

export type ConnectionQuality =
  | 'measuring'
  | 'connecting'
  | 'offline'
  | 'connected'
  | 'good'
  | 'fair'
  | 'poor';

/** Round trips at or above these feel slow in conversation. */
export const FAIR_LATENCY_MS = 150;
export const POOR_LATENCY_MS = 300;

const BROKEN = new Set(['failed', 'disconnected', 'closed']);

export function connectionLatency(data?: MediaDiagnostics | null) {
  return data?.publisher.roundTripMs ?? data?.subscriber.roundTripMs ?? null;
}

/** One at-a-glance verdict from signaling, both peers and the round trip. */
export function connectionQuality(
  data?: MediaDiagnostics | null
): ConnectionQuality {
  if (!data) return 'measuring';
  if (data.signaling !== 'open')
    return data.signaling === 'connecting' || data.signaling === 'new'
      ? 'connecting'
      : 'offline';
  if (BROKEN.has(data.publisher.state) || BROKEN.has(data.subscriber.state))
    return 'offline';
  const latency = connectionLatency(data);
  if (latency === null) return 'connected';
  if (latency >= POOR_LATENCY_MS) return 'poor';
  if (latency >= FAIR_LATENCY_MS) return 'fair';
  return 'good';
}

export const QUALITY_TONE: Record<
  ConnectionQuality,
  'muted' | 'good' | 'warning' | 'critical'
> = {
  measuring: 'muted',
  connecting: 'warning',
  offline: 'critical',
  connected: 'good',
  good: 'good',
  fair: 'warning',
  poor: 'critical',
};
