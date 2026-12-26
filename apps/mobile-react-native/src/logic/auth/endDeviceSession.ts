/** `unconfirmed`: the server may still hold the session; the person is told. */
export type EndSessionResult = 'ended' | 'unconfirmed';

export interface AuthServer {
  /** For example `https://auth.example.com/auth/v1`, without a final slash. */
  readonly authUrl: string;
  readonly apiKey: string;
  readonly fetch: (
    url: string,
    init: {
      method: 'POST';
      headers: Record<string, string>;
      body: string;
      signal: AbortSignal;
    }
  ) => Promise<Pick<Response, 'ok' | 'status' | 'text'>>;
  readonly timeoutMs?: number;
}

/** Answers that say the session is already gone, also with its account. */
const ENDED_CODES = new Set([
  'invalid_grant',
  'refresh_token_not_found',
  'session_expired',
  'session_not_found',
  'user_not_found',
]);

interface Answer {
  readonly ok: boolean;
  readonly status: number;
  readonly body: Record<string, unknown>;
}

function readBody(text: string): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(text);
    return value !== null && typeof value === 'object'
      ? (value as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

async function post(
  server: AuthServer,
  path: string,
  body: Record<string, string>,
  accessToken?: string
): Promise<Answer> {
  const abort = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new Error('timeout'));
      abort.abort();
    }, server.timeoutMs ?? 4000);
  });
  const request = async (): Promise<Answer> => {
    const response = await server.fetch(`${server.authUrl}/${path}`, {
      method: 'POST',
      headers: {
        apikey: server.apiKey,
        'Content-Type': 'application/json',
        ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
      },
      body: JSON.stringify(body),
      signal: abort.signal,
    });
    return {
      ok: response.ok,
      status: response.status,
      body: readBody(await response.text()),
    };
  };
  try {
    return await Promise.race([request(), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

function saysEnded({ status, body }: Answer): boolean {
  if (status < 400 || status >= 500) return false;
  const code = body.error_code ?? body.code ?? body.error;
  return typeof code === 'string' && ENDED_CODES.has(code);
}

/**
 * Ends one account's session on the server, for this device only. It works
 * from the account's own refresh token, so it needs neither the active
 * session nor touches another saved account. Never throws.
 *
 * The auth client's own `signOut()` ends the person's sessions on every
 * device unless it is given `scope: 'local'`.
 */
export async function endDeviceSession(
  server: AuthServer,
  refreshToken: string
): Promise<EndSessionResult> {
  if (refreshToken.trim().length === 0) return 'unconfirmed';
  try {
    const exchange = await post(server, 'token?grant_type=refresh_token', {
      refresh_token: refreshToken,
    });
    if (saysEnded(exchange)) return 'ended';
    const accessToken = exchange.body.access_token;
    if (!exchange.ok || typeof accessToken !== 'string' || !accessToken) {
      return 'unconfirmed';
    }
    const logout = await post(server, 'logout?scope=local', {}, accessToken);
    return logout.ok || saysEnded(logout) ? 'ended' : 'unconfirmed';
  } catch {
    return 'unconfirmed';
  }
}

/** Ends several accounts' sessions; one failure never stops the others. */
export async function endDeviceSessions(
  server: AuthServer,
  refreshTokens: readonly string[]
): Promise<EndSessionResult> {
  const results = await Promise.all(
    refreshTokens.map((token) => endDeviceSession(server, token))
  );
  return results.includes('unconfirmed') ? 'unconfirmed' : 'ended';
}
