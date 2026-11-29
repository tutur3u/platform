import { useEffect, useState } from 'react';
import type { MediaDiagnostics } from '../../lib/media-diagnostics';
import { connectionLatency } from './connection-quality';

export type LatencySample = { at: number; ms: number };

/** The last 30 round trips, one per diagnostics update. */
export function useLatencySamples(data?: MediaDiagnostics | null) {
  const [samples, setSamples] = useState<LatencySample[]>([]);
  useEffect(() => {
    const latency = connectionLatency(data);
    if (latency != null)
      setSamples((previous) => [
        ...previous.slice(-29),
        { at: Date.now(), ms: latency },
      ]);
  }, [data]);
  return samples;
}
