import { createHash, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { hostname } from 'node:os';
import { openBrowser } from './browser';
import {
  type CliSession,
  isSafeLocalBaseUrl,
  normalizeBaseUrl,
} from './config';

export interface CliTokenExchangeResponse {
  session: {
    access_token: string;
    expires_at?: number | null;
    expires_in?: number;
    refresh_expires_at?: number | null;
    refresh_expires_in?: number;
    refresh_token: string;
    token_type?: string;
  };
  email?: string | null;
  sessionCreated: boolean;
  userId: string;
  valid: boolean;
}

export const REMOTE_LOGIN_TOKEN_PREFIX = 'ttr_rlt_';
const REMOTE_LOGIN_TOKEN_PATTERN = /^ttr_rlt_[A-Za-z0-9_-]{43}$/u;

/** Single-use tokens minted by `ttr login remote`; accepted on stdin only. */
export function isRemoteLoginToken(value: string) {
  return value.startsWith(REMOTE_LOGIN_TOKEN_PREFIX);
}

/** This machine's short host name as a session label, or a generic one. */
export function getLocalSessionLabel(read: () => string = hostname) {
  let name = '';
  try {
    name = read().split('.')[0] ?? '';
  } catch {
    name = '';
  }
  const safe = name.replace(/[^A-Za-z0-9_-]/gu, '').slice(0, 64);
  return safe || 'Tuturuuu CLI';
}

function escapeHtml(value: string) {
  return value
    .replace(/&/gu, '&amp;')
    .replace(/</gu, '&lt;')
    .replace(/>/gu, '&gt;')
    .replace(/"/gu, '&quot;')
    .replace(/'/gu, '&#39;');
}

function getAuthBaseUrl(value: string) {
  const baseUrl = normalizeBaseUrl(value);
  const url = new URL(baseUrl);
  if (url.protocol !== 'https:' && !isSafeLocalBaseUrl(baseUrl)) {
    throw new Error('CLI authentication requires HTTPS except on localhost.');
  }
  return baseUrl;
}

export async function exchangeCliToken({
  codeVerifier,
  baseUrl,
  fetch = globalThis.fetch,
  token,
}: {
  baseUrl: string;
  codeVerifier?: string;
  fetch?: typeof globalThis.fetch;
  token: string;
}) {
  const response = await fetch(
    `${getAuthBaseUrl(baseUrl)}/api/cli/auth/verify`,
    {
      body: JSON.stringify({ token, codeVerifier }),
      headers: {
        'Content-Type': 'application/json',
        'X-CLI-Session-Name': getLocalSessionLabel(),
      },
      method: 'POST',
      redirect: 'error',
    }
  );

  if (!response.ok) {
    if (response.status === 403) {
      const body = await response.json().catch(() => null);
      if (body?.code === 'MFA_STALE') {
        throw new Error('MFA expired during login. Run ttr login --fresh-mfa.');
      }
    }
    throw new Error(`CLI token exchange failed: ${response.status}`);
  }

  const payload = (await response.json()) as CliTokenExchangeResponse;
  if (!payload.session?.access_token || !payload.session.refresh_token) {
    throw new Error('CLI token exchange did not return a session.');
  }

  return payload;
}

export interface RemoteLoginExchangeResponse extends CliTokenExchangeResponse {
  label?: string;
  sessionId?: string;
}

/** Exchanges a `ttr login remote` token for this host's own session. */
export async function exchangeRemoteLoginToken({
  baseUrl,
  fetch = globalThis.fetch,
  token,
}: {
  baseUrl: string;
  fetch?: typeof globalThis.fetch;
  token: string;
}) {
  if (!REMOTE_LOGIN_TOKEN_PATTERN.test(token)) {
    throw new Error('Remote login token is malformed.');
  }
  const response = await fetch(
    `${getAuthBaseUrl(baseUrl)}/api/cli/auth/remote/exchange`,
    {
      body: JSON.stringify({ token }),
      headers: { 'Content-Type': 'application/json' },
      method: 'POST',
      redirect: 'error',
    }
  );

  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as {
      code?: unknown;
    } | null;
    if (response.status === 409 || body?.code === 'REMOTE_LOGIN_REPLAYED') {
      throw new Error(
        'Remote login token was already used. Run ttr login remote again.'
      );
    }
    if (body?.code === 'REMOTE_LOGIN_EXPIRED') {
      throw new Error(
        'Remote login token expired. Run ttr login remote again.'
      );
    }
    throw new Error(`Remote login exchange failed: ${response.status}`);
  }

  const payload = (await response.json()) as RemoteLoginExchangeResponse;
  if (!payload.session?.access_token || !payload.session.refresh_token) {
    throw new Error('Remote login exchange did not return a session.');
  }
  return payload;
}

/**
 * Reads one token line from stdin for `--token -`. Nothing is written to
 * stdout or stderr, so the token never reaches a terminal or log.
 */
export async function readSecretFromStdin(
  stdin: AsyncIterable<string | Buffer> = process.stdin
) {
  let value = '';
  for await (const chunk of stdin) {
    value += chunk.toString();
    if (value.includes('\n') || value.length > 4096) break;
  }
  const token = value.split(/\r?\n/u, 1)[0]?.trim();
  if (!token || token.length > 4096) {
    throw new Error('No token was provided on stdin.');
  }
  return token;
}

export async function refreshCliSession({
  baseUrl,
  fetch = globalThis.fetch,
  refreshToken,
}: {
  baseUrl: string;
  fetch?: typeof globalThis.fetch;
  refreshToken: string;
}): Promise<CliSession> {
  const response = await fetch(
    `${getAuthBaseUrl(baseUrl)}/api/cli/auth/refresh`,
    {
      body: JSON.stringify({ refreshToken }),
      headers: {
        'Content-Type': 'application/json',
        'X-CLI-Session-Name': getLocalSessionLabel(),
      },
      method: 'POST',
    }
  );

  if (!response.ok) {
    throw new Error(`CLI session refresh failed: ${response.status}`);
  }

  const payload = (await response.json()) as CliTokenExchangeResponse;
  if (!payload.session?.access_token || !payload.session.refresh_token) {
    throw new Error('CLI session refresh did not return a session.');
  }

  return {
    accessToken: payload.session.access_token,
    expiresAt: payload.session.expires_at,
    refreshExpiresAt: payload.session.refresh_expires_at,
    refreshToken: payload.session.refresh_token,
    tokenType: payload.session.token_type,
  };
}

export function buildLoginUrl({
  baseUrl,
  mode,
  codeChallenge,
  freshMfa,
  redirectUri,
  state,
}: {
  baseUrl: string;
  mode?: 'copy';
  codeChallenge?: string;
  freshMfa?: boolean;
  redirectUri?: string;
  state: string;
}) {
  const url = new URL('/api/cli/auth/start', normalizeBaseUrl(baseUrl));
  url.searchParams.set('state', state);
  if (codeChallenge) url.searchParams.set('code_challenge', codeChallenge);
  if (freshMfa) url.searchParams.set('fresh_mfa', '1');

  if (mode) {
    url.searchParams.set('mode', mode);
  }

  if (redirectUri) {
    url.searchParams.set('redirect_uri', redirectUri);
  }

  return url.toString();
}

export async function readTokenFromStdin() {
  process.stdout.write('Paste token: ');
  for await (const chunk of process.stdin) {
    const token = chunk.toString().trim();
    if (token) {
      return token;
    }
  }

  throw new Error('No token was provided.');
}

export function createCliPkce() {
  const codeVerifier = randomBytes(32).toString('base64url');
  const codeChallenge = createHash('sha256')
    .update(codeVerifier)
    .digest('base64url');
  return { codeChallenge, codeVerifier };
}

export async function receiveTokenFromBrowser(
  baseUrl: string,
  freshMfa = false
) {
  const state = randomBytes(24).toString('hex');
  const { codeChallenge, codeVerifier } = createCliPkce();

  return new Promise<{ token: string; codeVerifier: string }>(
    (resolve, reject) => {
      const server = createServer((request, response) => {
        const url = new URL(request.url || '/', 'http://127.0.0.1');
        const token = url.searchParams.get('token');
        const returnedState = url.searchParams.get('state');
        const email = url.searchParams.get('email');
        const safeEmail = email ? escapeHtml(email) : null;

        if (url.pathname !== '/callback') {
          response.writeHead(404);
          response.end('Not found');
          return;
        }

        if (request.method !== 'GET' || returnedState !== state) {
          response.writeHead(400, { 'Content-Type': 'text/plain' });
          response.end('Invalid CLI login callback.');
          return;
        }

        if (!token) {
          const error = url.searchParams.get('error');
          const message =
            error === 'MFA_FACTOR_REQUIRED'
              ? 'Enroll an authenticator app in account settings, then restart CLI login.'
              : 'Fresh MFA verification did not complete. Restart CLI login.';
          response.writeHead(403, {
            'Content-Type': 'text/plain',
            'Cache-Control': 'no-store',
          });
          response.end(message);
          reject(new Error(message));
          server.close();
          return;
        }

        response.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-store',
          'Referrer-Policy': 'no-referrer',
        });
        response.end(
          `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Tuturuuu CLI login complete</title>
    <style>
      :root {
        color-scheme: light dark;
        font-family: Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      }

      body {
        align-items: center;
        background: Canvas;
        color: CanvasText;
        display: grid;
        margin: 0;
        min-height: 100vh;
        padding: 24px;
      }

      main {
        margin: 0 auto;
        max-width: 640px;
        width: min(100%, 640px);
      }

      h1 {
        font-size: 28px;
        line-height: 1.15;
        margin: 0 0 12px;
      }

      p {
        color: color-mix(in srgb, CanvasText 72%, Canvas);
        line-height: 1.6;
        margin: 0;
      }

      .account {
        margin-top: 16px;
      }
    </style>
  </head>
  <body>
    <main>
      <h1>Tuturuuu CLI login complete</h1>
      <p>Your dedicated CLI session is ready. You can close this tab and return to the terminal.</p>
      ${safeEmail ? `<p class="account">Signed in as <strong>${safeEmail}</strong>.</p>` : ''}
    </main>
  </body>
</html>`
        );
        resolve({ token, codeVerifier });
        server.close();
      });

      const timeout = setTimeout(() => {
        reject(new Error('Browser login timed out. Run ttr login again.'));
        server.close();
      }, 300_000);
      timeout.unref();
      server.once('close', () => clearTimeout(timeout));
      server.on('error', reject);
      server.listen(0, '127.0.0.1', async () => {
        const address = server.address();
        if (!address || typeof address === 'string') {
          reject(new Error('Could not start local login callback server.'));
          server.close();
          return;
        }

        const loginUrl = buildLoginUrl({
          baseUrl,
          codeChallenge,
          freshMfa,
          redirectUri: `http://127.0.0.1:${address.port}/callback`,
          state,
        });

        process.stdout.write('Opening browser for Tuturuuu CLI login...\n');
        const opened = await openBrowser(loginUrl);
        if (!opened) {
          process.stdout.write(`Open this URL to continue:\n${loginUrl}\n`);
        }
      });
    }
  );
}
