import { refreshCliSession } from './auth';
export { getLocalSessionLabel } from './auth';
import {
  type CliConfig,
  type CliSession,
  isSafeLocalBaseUrl,
  normalizeBaseUrl,
  writeCliConfig,
} from './config';

export type CliSessionFetchDeps = {
  fetch?: typeof globalThis.fetch;
  now?: () => number;
  writeConfig?: (config: CliConfig) => Promise<void>;
};

const REFRESH_SKEW_MS = 60_000;

function getApiOrigin(baseUrl: string) {
  const normalized = normalizeBaseUrl(baseUrl);
  const url = new URL(normalized);
  if (url.protocol !== 'https:' && !isSafeLocalBaseUrl(normalized)) {
    throw new Error('CLI session requests require HTTPS except on localhost.');
  }
  return url.origin;
}

/**
 * Calls a CLI-session endpoint with the saved session, refreshing it first
 * when it is about to expire and once more after a 401. `init` receives the
 * session in use so a body can carry its current refresh token.
 */
export async function cliSessionFetch(
  config: CliConfig,
  path: string,
  init: (session: CliSession) => RequestInit,
  deps: CliSessionFetchDeps = {}
) {
  const fetchImpl = deps.fetch ?? globalThis.fetch;
  const now = deps.now ?? Date.now;
  const writeConfig = deps.writeConfig ?? writeCliConfig;
  let session = config.session;
  if (!session?.accessToken || !session.refreshToken) {
    throw new Error('Not logged in. Run `ttr login` first.');
  }
  const origin = getApiOrigin(config.baseUrl);

  const refresh = async (current: CliSession) => {
    const next = await refreshCliSession({
      baseUrl: origin,
      fetch: (input, requestInit) =>
        fetchImpl(input, { ...requestInit, redirect: 'error' }),
      refreshToken: current.refreshToken,
    });
    config.session = next;
    await writeConfig({ ...config, session: next });
    return next;
  };

  if (
    session.expiresAt &&
    session.expiresAt * 1000 <= now() + REFRESH_SKEW_MS
  ) {
    session = await refresh(session);
  }

  const send = (current: CliSession) => {
    const requestInit = init(current);
    const headers = new Headers(requestInit.headers);
    headers.set('Authorization', `Bearer ${current.accessToken}`);
    return fetchImpl(`${origin}${path}`, {
      ...requestInit,
      headers,
      redirect: 'error',
    });
  };

  const response = await send(session);
  if (response.status !== 401) return response;
  return send(await refresh(session));
}

/** Reads a JSON error message without echoing anything else. */
export async function readCliApiError(response: Response, fallback: string) {
  const body = (await response.json().catch(() => null)) as {
    code?: unknown;
    error?: unknown;
  } | null;
  const message =
    typeof body?.error === 'string' && body.error.length <= 300
      ? body.error
      : fallback;
  return { code: typeof body?.code === 'string' ? body.code : null, message };
}
