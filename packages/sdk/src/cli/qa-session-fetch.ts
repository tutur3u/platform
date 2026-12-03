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
        if ([301, 302, 303, 307, 308].includes(status)) {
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
