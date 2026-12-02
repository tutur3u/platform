import { setTimeout as sleep } from 'node:timers/promises';
import { getAppBasePath, SHARED_APP_ORIGIN } from '@tuturuuu/utils/app-mounts';
import { Effect } from '@tuturuuu/utils/effect';
import {
  CalendarGatewayCredentialError,
  isCalendarGatewayCredential,
} from './credential';
import { calendarGatewayRoute } from './gateway-route';

export { GATEWAY_PREFIX } from './gateway-route';
export const GATEWAY_HEADER = 'x-tuturuuu-calendar-gateway';
const CALENDAR_ORIGIN = 'https://calendar.tuturuuu.com';
const MAX_REQUEST_BYTES = 512 * 1024;
const MAX_RESPONSE_BYTES = 8 * 1024 * 1024;
const FAILURE_HEADER = 'X-Tuturuuu-Calendar-Failure';

type GatewayFailure =
  | 'session-verification'
  | 'credential'
  | 'upstream-timeout'
  | 'upstream-transport'
  | 'upstream-http'
  | 'upstream-response';
// Scalar diagnostics only: never relay cookies, credentials or upstream routing.
const DIAGNOSTIC_HEADERS: Record<string, RegExp> = {
  'retry-after': /^[\w ,:+-]{1,128}$/,
  'x-proxy-block-reason': /^[a-zA-Z0-9_.:-]{1,96}$/,
  'x-ratelimit-policy': /^[a-zA-Z0-9_.:-]{1,96}$/,
  'x-ratelimit-caller-class': /^[a-zA-Z0-9_.:-]{1,96}$/,
  'x-ratelimit-window': /^[a-zA-Z0-9_.:-]{1,96}$/,
  'x-ratelimit-limit': /^\d{1,20}$/,
  'x-ratelimit-remaining': /^\d{1,20}$/,
  'x-ratelimit-reset': /^\d{1,20}$/,
  'x-abuse-challenge': /^turnstile$/,
  'x-vercel-mitigated': /^challenge$/,
};

type Dependencies = {
  verifyToken: (token: string) => Promise<boolean>;
  loadSecret: () => Promise<string>;
  fetch: typeof fetch;
};

class GatewayError extends Error {
  constructor(
    readonly status: number,
    message: string
  ) {
    super(message);
  }
}

function jsonError(status: number, message: string, failure?: GatewayFailure) {
  return Response.json(
    { message },
    {
      status,
      headers: {
        'Cache-Control': 'private, no-store',
        ...(failure ? { [FAILURE_HEADER]: failure } : {}),
      },
    }
  );
}

async function boundedBody(
  body: ReadableStream<Uint8Array> | null,
  limit: number,
  signal: AbortSignal,
  oversizedStatus: number
): Promise<Uint8Array<ArrayBuffer>> {
  if (!body) return new Uint8Array();
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  const abort = () => {
    void reader.cancel().catch(() => {});
  };
  signal.addEventListener('abort', abort, { once: true });
  try {
    while (true) {
      signal.throwIfAborted();
      const { done, value } = await reader.read();
      signal.throwIfAborted();
      if (done) break;
      size += value.byteLength;
      if (size > limit) {
        abort();
        throw new GatewayError(
          oversizedStatus,
          'Calendar payload is too large'
        );
      }
      chunks.push(value);
    }
    const result = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) {
      result.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return result;
  } finally {
    signal.removeEventListener('abort', abort);
    reader.releaseLock();
  }
}

async function fetchCalendarUpstream(
  fetchAttempt: () => Promise<Response>,
  signal: AbortSignal,
  canRetry: boolean
) {
  signal.throwIfAborted();
  let failure: 'transport' | 502 | 503 | 504 = 'transport';
  try {
    const first = await fetchAttempt();
    const status = first.status;
    if (
      !canRetry ||
      (status !== 502 && status !== 503 && status !== 504) ||
      first.headers.has('retry-after')
    ) {
      return first;
    }
    failure = status;
    void first.body?.cancel().catch(() => {});
  } catch (error) {
    if (!canRetry || signal.aborted) throw error;
  }
  await sleep(150 + Math.floor(Math.random() * 100), undefined, { signal });
  signal.throwIfAborted();
  console.warn('Mobile Calendar gateway retry', { failure });
  return fetchAttempt();
}

export function forwardCalendarRequest(request: Request, deps: Dependencies) {
  let stage = 'request';
  let deadline: AbortSignal | undefined;

  return Effect.runPromise(
    Effect.tryPromise({
      try: async () => {
        const incoming = new URL(request.url);
        const basePath = getAppBasePath('infra');
        const pathname =
          incoming.origin === SHARED_APP_ORIGIN &&
          basePath &&
          incoming.pathname.startsWith(`${basePath}/`)
            ? incoming.pathname.slice(basePath.length)
            : incoming.pathname;
        const route = calendarGatewayRoute(pathname);
        if (!route) {
          return jsonError(404, 'Calendar route not found');
        }
        if (!route.methods.includes(request.method)) {
          return jsonError(405, 'Method not allowed');
        }
        const match = /^Bearer ([^\s]+)$/i.exec(
          request.headers.get('authorization') ?? ''
        );
        stage = 'session-verification';
        if (!match?.[1] || !(await deps.verifyToken(match[1]))) {
          return jsonError(401, 'Unauthorized');
        }
        // Verification precedes both secret access and the upstream request.
        // Calendar independently verifies this same token and workspace access.
        stage = 'credential';
        const secret = await deps.loadSecret();
        if (!isCalendarGatewayCredential(secret)) {
          throw new CalendarGatewayCredentialError('credential-invalid');
        }
        deadline = AbortSignal.timeout(20_000);
        const signal = AbortSignal.any([request.signal, deadline]);
        const headers = new Headers({
          Authorization: `Bearer ${match[1]}`,
          Accept: 'application/json',
          [GATEWAY_HEADER]: secret,
        });
        for (const name of [
          'x-tuturuuu-offline-download',
          'x-tuturuuu-turnstile-token',
        ]) {
          const value = request.headers.get(name);
          if (value !== null) headers.set(name, value);
        }
        let body: Uint8Array<ArrayBuffer> | undefined;
        stage = 'request-body';
        if (request.body) {
          if (
            !/^application\/json(?:;|$)/i.test(
              request.headers.get('content-type') ?? ''
            )
          ) {
            return jsonError(415, 'Expected application/json');
          }
          body = await boundedBody(
            request.body,
            MAX_REQUEST_BYTES,
            signal,
            413
          );
          headers.set('Content-Type', 'application/json');
        }
        stage = 'upstream-fetch';
        const canRetry =
          request.method === 'GET' &&
          route.retryRead === true &&
          !headers.has('x-tuturuuu-offline-download');
        const upstream = await fetchCalendarUpstream(
          () =>
            deps.fetch(`${CALENDAR_ORIGIN}${route.path}${incoming.search}`, {
              method: request.method,
              headers,
              body,
              signal,
              redirect: 'manual',
              cache: 'no-store',
            }),
          signal,
          canRetry
        );
        stage = 'upstream-response';
        // Never forward the credentials through a redirect or relay HTML challenges.
        const invalidResponse =
          (upstream.status >= 300 && upstream.status < 400) ||
          (upstream.status !== 204 &&
            !/^application\/json(?:;|$)/i.test(
              upstream.headers.get('content-type') ?? ''
            ));
        const failure =
          upstream.status >= 500
            ? 'upstream-http'
            : invalidResponse
              ? 'upstream-response'
              : undefined;
        if (failure) {
          console.error('Mobile Calendar gateway upstream failure', {
            status: upstream.status,
            failure,
          });
        }
        if (invalidResponse) {
          void upstream.body?.cancel().catch(() => {});
          return jsonError(502, 'Calendar service unavailable', failure);
        }
        const bytes = await boundedBody(
          upstream.body,
          MAX_RESPONSE_BYTES,
          signal,
          502
        );
        const responseHeaders = new Headers({
          'Cache-Control': 'private, no-store',
          'Content-Type': 'application/json',
        });
        if (failure) responseHeaders.set(FAILURE_HEADER, failure);
        for (const [name, pattern] of Object.entries(DIAGNOSTIC_HEADERS)) {
          const value = upstream.headers.get(name);
          if (value && pattern.test(value)) responseHeaders.set(name, value);
        }
        if (
          upstream.status === 429 &&
          ![
            'x-proxy-block-reason',
            'x-ratelimit-policy',
            'x-ratelimit-caller-class',
            'x-ratelimit-window',
          ].some((name) => responseHeaders.has(name))
        ) {
          responseHeaders.set('X-Proxy-Block-Reason', 'upstream-or-edge');
          responseHeaders.set('X-RateLimit-Policy', 'calendar-upstream');
          responseHeaders.set('X-RateLimit-Caller-Class', 'unknown');
          responseHeaders.set('X-RateLimit-Window', 'unknown');
        }
        return new Response(upstream.status === 204 ? null : bytes, {
          status: upstream.status,
          headers: responseHeaders,
        });
      },
      catch: (error) => error,
    }).pipe(
      Effect.catchAll((error) => {
        if (error instanceof GatewayError) {
          const failure =
            error.status === 502 ? 'upstream-response' : undefined;
          if (failure && !request.signal.aborted) {
            console.error('Mobile Calendar gateway failure', {
              stage,
              failure,
            });
          }
          return Effect.succeed(
            jsonError(error.status, error.message, failure)
          );
        }
        const failure =
          stage === 'session-verification' || stage === 'credential'
            ? stage
            : deadline?.aborted
              ? 'upstream-timeout'
              : stage === 'upstream-fetch'
                ? 'upstream-transport'
                : stage === 'upstream-response'
                  ? stage
                  : undefined;
        if (!request.signal.aborted) {
          console.error('Mobile Calendar gateway failure', {
            stage,
            failure,
            ...(error instanceof CalendarGatewayCredentialError
              ? { reason: error.reason }
              : {}),
          });
        }
        return Effect.succeed(
          jsonError(503, 'Calendar gateway unavailable', failure)
        );
      })
    )
  );
}
