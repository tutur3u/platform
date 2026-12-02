import { randomBytes } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createCliPkce } from '../auth';
import {
  CLI_AUTHORIZE_PATH,
  CLI_TOKEN_PATH,
  EdufestApiError,
  EdufestClient,
} from './client';
import { approvedLoginOrigin, type StoredSession } from './targets';

const LOGIN_TIMEOUT_MS = 5 * 60_000;
const MAX_SESSION_MS = 12 * 3_600_000;

/** Shown by both the CLI and the approval page, so the operator approves their own request. */
export function confirmationCode(state: string) {
  const code = state.slice(0, 8).toUpperCase();
  return `${code.slice(0, 4)}-${code.slice(4)}`;
}

export function buildAuthorizeUrl(
  baseUrl: string,
  redirectUri: string,
  state: string,
  codeChallenge: string
) {
  const url = new URL(CLI_AUTHORIZE_PATH, baseUrl);
  url.searchParams.set('redirect_uri', redirectUri);
  url.searchParams.set('state', state);
  url.searchParams.set('code_challenge', codeChallenge);
  url.searchParams.set('code_challenge_method', 'S256');
  return url.toString();
}

/** Waits for one loopback callback carrying `code` and the matching `state`. */
export function waitForCode(
  server: Server,
  state: string,
  timeoutMs = LOGIN_TIMEOUT_MS
) {
  return new Promise<string>((resolve, reject) => {
    const timer = setTimeout(() => {
      server.close();
      reject(new Error('EduFest login timed out.'));
    }, timeoutMs);
    server.on('request', (request, response) => {
      const url = new URL(request.url || '/', 'http://127.0.0.1');
      if (url.pathname !== '/callback') {
        response.writeHead(404).end('Not found');
        return;
      }
      const code = url.searchParams.get('code');
      if (
        request.method !== 'GET' ||
        url.searchParams.get('state') !== state ||
        !code
      ) {
        response
          .writeHead(400, { 'content-type': 'text/plain' })
          .end('Invalid EduFest login callback.');
        return;
      }
      response
        .writeHead(200, {
          'content-type': 'text/plain',
          'cache-control': 'no-store',
        })
        .end('EduFest admin CLI signed in. You can close this tab.');
      clearTimeout(timer);
      server.close();
      resolve(code);
    });
  });
}

export interface TokenResponse {
  expiresAt: number;
  token: string;
  user?: { email?: string | null; id: string };
}

export function parseTokenResponse(
  payload: unknown,
  now = Date.now()
): TokenResponse {
  const value = payload as Partial<TokenResponse> | null;
  if (
    !value ||
    typeof value.token !== 'string' ||
    value.token.length < 32 ||
    value.token.length > 512
  )
    throw new Error('EduFest admin did not return a CLI token.');
  if (typeof value.expiresAt !== 'number' || value.expiresAt <= now)
    throw new Error('EduFest admin returned an expired CLI token.');
  return {
    // Never keep a token longer than the contract allows, whatever the server says.
    expiresAt: Math.min(value.expiresAt, now + MAX_SESSION_MS),
    token: value.token,
    user:
      value.user && typeof value.user.id === 'string'
        ? {
            id: value.user.id,
            ...(typeof value.user.email === 'string'
              ? { email: value.user.email }
              : {}),
          }
        : undefined,
  };
}

export async function loginWithBrowser({
  baseUrl,
  fetch,
  open,
  print,
}: {
  baseUrl: string;
  fetch?: typeof globalThis.fetch;
  open: (url: string) => void;
  print: (line: string) => void;
}): Promise<StoredSession> {
  baseUrl = approvedLoginOrigin(baseUrl);
  const state = randomBytes(24).toString('hex');
  const { codeChallenge, codeVerifier } = createCliPkce();
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  const redirectUri = `http://127.0.0.1:${port}/callback`;
  const url = buildAuthorizeUrl(baseUrl, redirectUri, state, codeChallenge);
  const code = waitForCode(server, state);
  print(
    `Opening ${new URL(baseUrl).host} to sign in. If nothing opens, visit:\n${url}`
  );
  print(`Approve only if the page shows the code ${confirmationCode(state)}.`);
  print(
    'If the browser asks you to run login again after signing in, press Ctrl+C and rerun this command.'
  );
  open(url);
  const client = new EdufestClient({ baseUrl, fetch });
  const payload = await client
    .request(
      'POST',
      CLI_TOKEN_PATH,
      {
        code: await code,
        code_verifier: codeVerifier,
        redirect_uri: redirectUri,
      },
      { auth: false }
    )
    .catch((error: unknown) => {
      if (error instanceof EdufestApiError && error.code === 'forbidden')
        throw new Error(
          'Signed in, but this account is not an EduFest organiser with platform admin access.'
        );
      throw error;
    });
  const token = parseTokenResponse(payload);
  return { baseUrl, ...token };
}
