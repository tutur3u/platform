// Serves Tuturuuu (Canary) at https://tuturuuu.com/desktop/canary/ to people whose
// account may have it. The website decides that again for every request.
import { CANARY, describeCanary } from './canary.mjs';
import { serve } from './serve.mjs';

const ORIGIN = 'https://tuturuuu.com';
const ACCESS = `${ORIGIN}/api/v1/desktop/canary-access`;
const NAME = 'Tuturuuu-Desktop-Canary/1';
const PATIENCE_MS = 10_000;
// The website checks the signature. This only refuses what can't be a token.
const BEARER = /^Bearer [\w-]+\.[\w-]+\.[\w-]+$/u;
const LONGEST = 8192;

const files = serve(CANARY, describeCanary, 'CANARY');

const refuse = (status, headers = {}) =>
  new Response(null, {
    status,
    headers: {
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
      ...headers,
    },
  });
const signIn = () => refuse(401, { 'WWW-Authenticate': 'Bearer' });
const later = () => refuse(503, { 'Retry-After': '60' });

/**
 * Asks the website once, with the person's own token and a fixed name for this
 * Worker, because the website refuses callers without one. Only 204 opens a
 * file. An answer that is not a decision is "later", so a fault of ours never
 * looks as if somebody had lost access.
 */
async function refusal(authorization) {
  const { status, headers } = await fetch(ACCESS, {
    method: 'POST',
    headers: { Authorization: authorization, 'User-Agent': NAME },
    redirect: 'manual',
    signal: AbortSignal.timeout(PATIENCE_MS),
  });
  if (status === 204) return null;
  if (status === 401) return signIn();
  // The website's own guard answers 403 when only the second step is missing.
  if (status === 403)
    return headers.get('X-Tuturuuu-Auth-Assurance') === 'required'
      ? signIn()
      : refuse(403);
  return later();
}

export default {
  async fetch(request, env) {
    try {
      const url = new URL(request.url);
      if (
        url.origin !== ORIGIN ||
        url.search ||
        !url.pathname.startsWith(CANARY) ||
        !describeCanary(url.pathname.slice(CANARY.length))
      )
        return refuse(404);
      if (!['GET', 'HEAD'].includes(request.method))
        return refuse(405, { Allow: 'GET, HEAD' });
      const authorization = request.headers.get('Authorization') ?? '';
      if (authorization.length > LONGEST || !BEARER.test(authorization))
        return signIn();
      return (
        (await refusal(authorization)) ?? (await files.fetch(request, env))
      );
    } catch {
      return later();
    }
  },
};
