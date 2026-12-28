import { createHash, timingSafeEqual } from 'node:crypto';
import { LumenError } from '../errors';
import type { Logger } from '../logs/logger';
import { redactStoredText, registerSecret } from '../secrets/redact';
import { NoAnswer } from '../usage/no-answer';
import type { Assets } from './assets';
import { SWITCHES } from '../switches';
import { FRAME_CODE, PDF_FRAME } from '../ui/files/pdf-frame';
import { PDF_WORKER } from '../ui/files/pdf-limits';
import { DEFAULT_BODY_LIMIT, dispatch, type Route } from './router';

export const TOKEN_HEADER = 'x-lumen-token';

const SECURITY_HEADERS = {
  'Content-Security-Policy':
    "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; font-src 'self' data:; media-src blob:; frame-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Cache-Control': 'no-store',
};

/**
 * The frame whose worker reads PDFs gets files from anywhere. It belongs to no address, runs one script and the worker that
 * script makes, and reaches nothing, not even Lumen. Only Lumen's own page may show it.
 */
const PDF_FRAME_HEADERS = {
  ...SECURITY_HEADERS, 'X-Frame-Options': 'SAMEORIGIN',
  'Content-Security-Policy': `sandbox allow-scripts; default-src 'none'; script-src 'sha256-${createHash('sha256').update(FRAME_CODE).digest('base64')}'; worker-src blob:; base-uri 'none'; form-action 'none'; frame-ancestors 'self'`,
};

function json(value: unknown, status = 200) {
  return Response.json(value ?? null, { status, headers: SECURITY_HEADERS });
}

function sameToken(given: string | null, expected: string) {
  const a = Buffer.from(given ?? '');
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export interface ServerOptions {
  port: number;
  token: string;
  routes: Route[];
  assets: Assets | null;
  rootProjectId?: string;
  /** Another address for the main page, asked at each visit. The browser keeps what follows the #, such as the session. */
  startPath?: () => string | undefined;
  logger?: Logger;
}

/**
 * Serves the UI and API on the loopback interface only. No CORS headers are
 * ever sent: nothing but Lumen's own page may read a response.
 */
export function startServer({ port, token, routes, assets, logger, rootProjectId, startPath }: ServerOptions) {
  registerSecret(token);
  const serverFailure = () => {
    logger?.log('error', 'server', 'dispatch', 'internal_error');
    return json({ error: 'internal_error' }, 500);
  };
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port,
    maxRequestBodySize: Math.max(DEFAULT_BODY_LIMIT, ...routes.map((route) => route.bodyLimit ?? DEFAULT_BODY_LIMIT)),
    // Generation can take up to two minutes.
    idleTimeout: 180,
    async fetch(request) {
      const hosts = [`127.0.0.1:${server.port}`, `localhost:${server.port}`];
      // A rebound DNS name reaches this socket with its own Host header.
      if (!hosts.includes(request.headers.get('host') ?? '')) {
        return json({ error: 'forbidden' }, 403);
      }
      const origin = request.headers.get('origin');
      if (origin && !hosts.some((host) => origin === `http://${host}`)) {
        return json({ error: 'forbidden' }, 403);
      }

      const { pathname } = new URL(request.url);
      if (!pathname.startsWith('/api/')) {
        if (assets === null) return json({ error: 'not_found' }, 404);
        if (request.method === 'GET' && rootProjectId && pathname === '/project/' + rootProjectId) {
          return new Response(null, { status: 302, headers: { ...SECURITY_HEADERS, Location: '/' + new URL(request.url).search } });
        }
        const start = request.method === 'GET' && pathname === '/' ? startPath?.() : undefined;
        if (start) return new Response(null, { status: 302, headers: { ...SECURITY_HEADERS, Location: start + new URL(request.url).search } });
        const shell = /^\/project\/[0-9a-f-]{36}$/.test(pathname) ? '/' : pathname;
        const asset = request.method === 'GET' && (SWITCHES.pdfPages || shell !== PDF_FRAME && shell !== PDF_WORKER) ? assets[shell] : undefined;
        if (!asset) return json({ error: 'not_found' }, 404);
        return new Response(asset.body, {
          headers: { ...(shell === PDF_FRAME ? PDF_FRAME_HEADERS : SECURITY_HEADERS), 'Content-Type': asset.type },
        });
      }

      // A custom header cannot be sent cross-origin without a CORS preflight,
      // which is never granted.
      if (!sameToken(request.headers.get(TOKEN_HEADER), token)) {
        return json({ error: 'unauthorized' }, 401);
      }
      try {
        const value = await dispatch(routes, request);
        if (!(value instanceof Response)) return json(value);
        for (const [key, header] of Object.entries(SECURITY_HEADERS)) value.headers.set(key, header);
        return value;
      } catch (error) {
        if (error instanceof LumenError) {
          const detail = error.detail === undefined ? undefined : redactStoredText(error.detail);
          return json({ error: error.code, detail, spent: error instanceof NoAnswer ? error.spent : undefined }, error.status);
        }
        return serverFailure();
      }
    },
    error: serverFailure,
  });
  return server;
}
