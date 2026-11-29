import { signRealtimePayload } from '@tuturuuu/realtime/core/token';
import {
  type DocsScope,
  docsRoomKey,
} from '@tuturuuu/realtime/documents/server';

export function controlRoom(
  operation: 'initialize' | 'stop' | 'snapshot' | 'recover',
  scope: DocsScope,
  {
    base,
    seed,
    lease,
    serviceSecret,
    stopSecret,
  }: {
    base: string;
    seed: Uint8Array<ArrayBuffer>;
    lease: number;
    serviceSecret: string;
    stopSecret: string;
  }
) {
  const token = signRealtimePayload(
    {
      ...scope,
      aud: 'tuturuuu.docs.service',
      operation,
      exp: Math.floor(Date.now() / 1000) + 15,
    },
    operation === 'initialize' ? serviceSecret : stopSecret
  );
  return fetch(`${base}/${operation}/${docsRoomKey(scope)}`, {
    method: 'POST',
    body: operation === 'initialize' ? seed : undefined,
    headers: {
      Authorization: `Bearer ${token}`,
      'x-docs-expiry': String(lease),
    },
  });
}
