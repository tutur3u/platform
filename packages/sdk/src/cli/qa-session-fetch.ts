import { type IncomingMessage, request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { isSafeLocalBaseUrl } from './config';

const SESSION_PATH = /^\/api\/v1\/admin\/qa\/test-users\/[^/]+\/session$/u;

const SESSION_TIMEOUT_MS = 30_000;
const MAX_RESPONSE_BYTES = 1024 * 1024;

async function readResponseBody(response: IncomingMessage) {
  const tooLarge = new Error('QA session response exceeds 1 MiB.');
  if (Number(response.headers['content-length']) > MAX_RESPONSE_BYTES) {
    throw tooLarge;
  }

  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of response) {
    size += chunk.length;
    if (size > MAX_RESPONSE_BYTES) throw tooLarge;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, size);
}

/** Send QA session requests without Fetch Metadata synthesized by Node fetch. */
export const fetchQaSession: typeof fetch = async (input, init) => {
  const source = input instanceof Request ? input : undefined;
  if ((init?.method ?? source?.method) !== 'POST') {
    return globalThis.fetch(input, init);
  }

  const url = new URL(source?.url ?? String(input));
  if (!SESSION_PATH.test(url.pathname)) return globalThis.fetch(input, init);

  if (url.protocol !== 'https:' && !isSafeLocalBaseUrl(url.href)) {
    throw new Error('QA session requests require HTTPS except on localhost.');
  }
  const deadline = AbortSignal.timeout(SESSION_TIMEOUT_MS);
  const callerSignal = init?.signal ?? source?.signal;
  const signal = callerSignal
    ? AbortSignal.any([callerSignal, deadline])
    : deadline;
  const body = init?.body !== undefined ? init.body : await source?.text();
  if (typeof body !== 'string') {
    throw new Error('QA session requests require a JSON body.');
  }
  const headers = Object.fromEntries(
    new Headers(init?.headers ?? source?.headers)
  );
  const send = url.protocol === 'https:' ? httpsRequest : httpRequest;
  return new Promise<Response>((resolve, reject) => {
    const request = send(
      url,
      {
        method: 'POST',
        headers: {
          accept: 'application/json',
          'user-agent': 'ttr',
          ...headers,
          'content-length': Buffer.byteLength(body),
        },
        signal,
      },
      (response) => {
        const status = response.statusCode ?? 502;
        if (
          [301, 302, 303, 307, 308].includes(status) &&
          (init?.redirect ?? source?.redirect) !== 'manual'
        ) {
          request.destroy();
          reject(new Error('QA session requests cannot follow redirects.'));
          return;
        }

        const responseHeaders = new Headers();
        for (let i = 0; i < response.rawHeaders.length; i += 2) {
          responseHeaders.append(
            response.rawHeaders[i]!,
            response.rawHeaders[i + 1]!
          );
        }
        const hasBody = status !== 204 && status !== 205 && status !== 304;
        resolve(
          readResponseBody(response)
            .catch((error: unknown) => {
              request.destroy();
              throw error;
            })
            .then(
              (bytes) =>
                new Response(hasBody ? bytes : null, {
                  status,
                  headers: responseHeaders,
                })
            )
        );
      }
    );
    request.once('error', reject);
    request.end(body);
  });
};

const REPORTED_STATUSES = new Set([
  400, 401, 403, 404, 409, 410, 422, 429, 500, 502, 503, 504,
]);

/** Bound an automation invocation to one write at its exact QA API endpoint. */
export function createOneShotQaFetch(
  origin: string,
  path: string,
  report: (category: string) => void
): typeof fetch {
  let sent = false;
  return async (input, init) => {
    const source = input instanceof Request ? input : undefined;
    const url = new URL(source?.url ?? String(input));
    if ((init?.method ?? source?.method) !== 'POST' || url.pathname !== path) {
      return fetchQaSession(input, init);
    }
    if (url.origin !== origin) throw new Error('QA_GUARD_wrong_origin');
    if (sent) throw new Error('QA_GUARD_repeat_blocked');
    sent = true;
    let response: Response;
    try {
      response = await fetchQaSession(input, { ...init, redirect: 'error' });
    } catch {
      throw new Error('QA_GUARD_fetch_failed');
    }
    // Keep these responses from triggering an auth refresh or rate-limit retry.
    if (response.status === 401 || response.status === 429) {
      await response.body?.cancel().catch(() => undefined);
      throw new Error(`QA_GUARD_http_${response.status}`);
    }
    if (!response.ok) {
      report(
        REPORTED_STATUSES.has(response.status)
          ? `http_${response.status}`
          : 'http_other'
      );
    }
    return response;
  };
}
