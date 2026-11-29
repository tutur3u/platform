import {
  signRealtimePayload,
  verifyRealtimePayload,
} from '@tuturuuu/realtime/core/token';
import {
  type DocsScope,
  type DocsServiceOperation,
  docsServiceSchema,
  serviceRequestHeaders,
} from '@tuturuuu/realtime/documents/server';

export interface Env {
  DOCS_ROOM: DurableObjectNamespace;
  DOCS_REALTIME_ENABLED?: string;
  DOCS_REALTIME_DOCUMENT_IDS?: string;
  DOCS_REALTIME_ORIGIN?: string;
  DOCS_REALTIME_API_URL?: string;
  DOCS_REALTIME_TICKET_SECRET?: string;
  DOCS_REALTIME_SERVICE_SECRET?: string;
  DOCS_REALTIME_STOP_SECRET?: string;
}

export function docsSecretsAreDistinct(env: Env) {
  const secrets = [
    env.DOCS_REALTIME_TICKET_SECRET,
    env.DOCS_REALTIME_SERVICE_SECRET,
    env.DOCS_REALTIME_STOP_SECRET,
  ].map((secret) => secret?.trim());
  return secrets.every(Boolean) && new Set(secrets).size === 3;
}

export function readServiceTicket(
  request: Request,
  secret: string | undefined
) {
  if (!secret?.trim()) return null;
  const token = request.headers
    .get('Authorization')
    ?.match(/^Bearer (\S+)$/)?.[1];
  if (!token) return null;
  const result = docsServiceSchema.safeParse(
    verifyRealtimePayload(token, secret)
  );
  const now = Date.now() / 1000;
  return result.success && result.data.exp > now && result.data.exp <= now + 60
    ? result.data
    : null;
}

export async function callPlatform(
  env: Env,
  scope: DocsScope,
  operation: Extract<DocsServiceOperation, 'publish' | 'stop'>,
  body?: Uint8Array<ArrayBuffer>,
  cursor?: number
) {
  try {
    const headers = serviceRequestHeaders(
      signRealtimePayload(
        {
          workspace: scope.workspace,
          document: scope.document,
          epoch: scope.epoch,
          aud: 'tuturuuu.docs.service',
          operation,
          ...(operation === 'stop' && cursor !== undefined
            ? { recovery: true }
            : {}),
          exp: Math.ceil(Date.now() / 1000) + 15,
        },
        env.DOCS_REALTIME_SERVICE_SECRET
      ),
      'application/octet-stream'
    );
    if (cursor !== undefined) headers['x-docs-cursor'] = String(cursor);
    const url = new URL(
      `/api/v1/realtime/docs/${operation}`,
      env.DOCS_REALTIME_API_URL
    );
    const response = await fetch(url, {
      method: 'POST',
      headers,
      body,
      redirect: 'manual',
      signal: AbortSignal.timeout(8000),
    });
    return response.status;
  } catch (error) {
    console.warn('Docs realtime platform request failed', {
      operation,
      error: error instanceof Error ? error.message : 'transport error',
    });
    return 503;
  }
}
