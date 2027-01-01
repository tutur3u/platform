import { refreshCliSession } from './auth';
import { CLI_EXIT } from './cli-contracts';
import { type CliSessionFetchDeps, cliSessionFetch } from './cli-session-api';
import {
  type CliConfig,
  type CliSession,
  DEFAULT_BASE_URL,
  writeCliConfig,
} from './config';
import { SESSION_ID_PATTERN } from './sessions-command';

/** Upper bound for all server calls, so logging out offline stays quick. */
const SERVER_TIMEOUT_MS = 10_000;

type LogoutDeps = Pick<CliSessionFetchDeps, 'fetch' | 'now' | 'writeConfig'> & {
  setExitCode?: (code: number) => void;
  stderr?: Pick<NodeJS.WriteStream, 'write'>;
  stdout?: Pick<NodeJS.WriteStream, 'write'>;
  timeoutMs?: number;
};

export type LogoutResult = {
  /** When access issued before the logout stops working, if still ahead. */
  accessExpiresAt: string | null;
  loggedOut: true;
  /**
   * `ended`: confirmed by the server. `expired`: by its saved expiry time.
   * `none`: nothing was saved. `unconfirmed`: it can still be valid.
   */
  serverSession: 'ended' | 'expired' | 'none' | 'unconfirmed';
  sessionExpiresAt: string | null;
  sessionId: string | null;
};

function readSessionId(accessToken: unknown) {
  if (typeof accessToken !== 'string' || !accessToken.startsWith('ttr_app_')) {
    return null;
  }
  try {
    const claims = JSON.parse(
      Buffer.from(accessToken.split('.')[1] ?? '', 'base64url').toString('utf8')
    ) as { cli_session_id?: unknown } | null;
    const id = claims?.cli_session_id;
    return typeof id === 'string' && SESSION_ID_PATTERN.test(id) ? id : null;
  } catch {
    return null;
  }
}

function toIsoTime(seconds?: number | null) {
  if (typeof seconds !== 'number') return null;
  const date = new Date(seconds * 1000);
  return Number.isNaN(date.getTime())
    ? null
    : date.toISOString().replace(/\.\d{3}Z$/u, 'Z');
}

/** Asks the server to end the saved session. Never throws. */
async function endServerSession(
  config: CliConfig,
  saved: CliSession,
  deps: LogoutDeps
): Promise<Omit<LogoutResult, 'loggedOut'>> {
  const now = deps.now ?? Date.now;
  const fetchImpl = deps.fetch ?? globalThis.fetch;
  const signal = AbortSignal.timeout(deps.timeoutMs ?? SERVER_TIMEOUT_MS);
  // Holds the newest session, so a refreshed one never reaches the saved config.
  const working = { ...config, session: saved };
  let sessionId = readSessionId(saved.accessToken);
  let inactive = false;

  const result = (ended: boolean) => {
    const { refreshExpiresAt } = working.session;
    const expired = !!refreshExpiresAt && refreshExpiresAt * 1000 <= now();
    const accessExpiry = Math.max(
      saved.expiresAt ?? 0,
      working.session.expiresAt ?? 0
    );
    return {
      accessExpiresAt:
        accessExpiry * 1000 > now() ? toIsoTime(accessExpiry) : null,
      serverSession: ended
        ? ('ended' as const)
        : expired
          ? ('expired' as const)
          : ('unconfirmed' as const),
      sessionExpiresAt: toIsoTime(refreshExpiresAt),
      sessionId,
    };
  };

  const boundedFetch = (async (input, init) => {
    const response = await fetchImpl(input, {
      ...init,
      redirect: 'error',
      signal,
    });
    if (init?.method === 'DELETE' && response.status === 401) {
      const body = (await response
        .clone()
        .json()
        .catch(() => null)) as { code?: unknown } | null;
      inactive ||= body?.code === 'CLI_SESSION_INACTIVE';
    }
    return response;
  }) as typeof globalThis.fetch;

  try {
    if (!sessionId) {
      // Sessions without an ID are registered, and get one, on refresh.
      working.session = await refreshCliSession({
        baseUrl: config.baseUrl,
        fetch: boundedFetch,
        refreshToken: saved.refreshToken,
      });
      sessionId = readSessionId(working.session.accessToken);
      if (!sessionId) return result(false);
    }
    const response = await cliSessionFetch(
      working,
      `/api/cli/sessions/${sessionId}`,
      () => ({ method: 'DELETE' }),
      {
        fetch: boundedFetch,
        now,
        // The saved session is removed next, so a refreshed one is not stored.
        writeConfig: async () => {},
      }
    );
    const body = (await response.json().catch(() => null)) as {
      revoked?: unknown;
      sessionId?: unknown;
    } | null;
    return result(
      response.ok && body?.revoked === true && body.sessionId === sessionId
    );
  } catch {
    return result(inactive);
  }
}

function describeUnconfirmed(result: Omit<LogoutResult, 'loggedOut'>) {
  const until = result.sessionExpiresAt
    ? ` until ${result.sessionExpiresAt}`
    : '';
  const next = result.sessionId
    ? 'To end it, run `ttr login` here or use another signed-in machine, then ' +
      `\`ttr sessions revoke ${result.sessionId}\`.\n`
    : 'It has no session ID, so `ttr sessions list` may not show it.\n';
  return (
    'Logged out on this machine only. The server did not confirm that the ' +
    `session ended, so it can still be valid${until}.\n${next}`
  );
}

/** `ttr logout`: ends the session on the server, then clears the saved one. */
export async function runLogoutCommand(
  options: { config: CliConfig; json: boolean },
  deps: LogoutDeps = {}
): Promise<LogoutResult> {
  const { config, json } = options;
  const stdout = deps.stdout ?? process.stdout;
  const stderr = deps.stderr ?? process.stderr;
  const writeConfig = deps.writeConfig ?? writeCliConfig;

  const server = config.session
    ? await endServerSession(config, config.session, deps)
    : {
        accessExpiresAt: null,
        serverSession: 'none' as const,
        sessionExpiresAt: null,
        sessionId: null,
      };
  await writeConfig({ baseUrl: config.baseUrl || DEFAULT_BASE_URL });

  const result: LogoutResult = { loggedOut: true, ...server };
  if (json) stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  if (server.serverSession === 'unconfirmed') {
    stderr.write(describeUnconfirmed(server));
    const setExitCode =
      deps.setExitCode ??
      ((code: number) => {
        process.exitCode = code;
      });
    setExitCode(CLI_EXIT.unavailable);
  } else if (!json) {
    const access = server.accessExpiresAt
      ? ` Access already issued can work until ${server.accessExpiresAt}.`
      : '';
    stdout.write(
      {
        ended: `Logged out. The session has ended and cannot be renewed.${access}\n`,
        expired: 'Logged out. The session had already expired.\n',
        none: 'Not logged in. The saved context was cleared.\n',
      }[server.serverSession]
    );
  }
  return result;
}
