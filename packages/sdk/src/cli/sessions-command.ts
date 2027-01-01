import {
  type CliSessionFetchDeps,
  cliSessionFetch,
  readCliApiError,
} from './cli-session-api';
import type { CliConfig } from './config';

export type CliSessionRow = {
  createdAt: string;
  expiresAt: string;
  id: string;
  label: string;
  lastRefreshedAt: string | null;
  minterSessionId: string | null;
  origin: 'interactive' | 'remote';
  revokedAt: string | null;
  targetHost: string | null;
};

type SessionsDeps = CliSessionFetchDeps & {
  stdout?: Pick<NodeJS.WriteStream, 'write'>;
};

export const SESSION_ID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;

function formatTime(value: string | null) {
  if (!value) return '-';
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? '-'
    : date.toISOString().replace(/\.\d{3}Z$/u, 'Z');
}

export function renderSessionTable(
  sessions: CliSessionRow[],
  currentSessionId: string | null
) {
  if (sessions.length === 0) return 'No CLI sessions.\n';
  const rows = sessions.map((session) => [
    `${session.id === currentSessionId ? '*' : ' '} ${session.id}`,
    session.label,
    session.origin,
    session.targetHost ?? '-',
    formatTime(session.createdAt),
    formatTime(session.expiresAt),
    session.revokedAt ? 'revoked' : 'active',
  ]);
  const header = [
    '  ID',
    'LABEL',
    'ORIGIN',
    'HOST',
    'CREATED',
    'EXPIRES',
    'STATUS',
  ];
  const widths = header.map((title, column) =>
    Math.max(title.length, ...rows.map((row) => row[column]!.length))
  );
  const lines = [header, ...rows].map((row) =>
    row
      .map((cell, column) => cell.padEnd(widths[column]!))
      .join('  ')
      .trimEnd()
  );
  return `${lines.join('\n')}\n* this session\n`;
}

async function listSessions(config: CliConfig, deps: SessionsDeps) {
  const response = await cliSessionFetch(
    config,
    '/api/cli/sessions',
    () => ({ method: 'GET' }),
    deps
  );
  if (!response.ok) {
    const { message } = await readCliApiError(
      response,
      `Listing CLI sessions failed: ${response.status}`
    );
    throw new Error(message);
  }
  return (await response.json()) as {
    currentSessionId: string | null;
    sessions: CliSessionRow[];
  };
}

async function revokeSession(
  config: CliConfig,
  sessionId: string,
  deps: SessionsDeps
) {
  const response = await cliSessionFetch(
    config,
    `/api/cli/sessions/${sessionId}`,
    () => ({ method: 'DELETE' }),
    deps
  );
  if (!response.ok) {
    const { message } = await readCliApiError(
      response,
      `Revoking the CLI session failed: ${response.status}`
    );
    throw new Error(message);
  }
  return readSessionRevocation(response);
}

export async function readSessionRevocation(response: Response) {
  return (await response.json()) as { revoked: boolean; sessionId: string };
}

/** `ttr sessions list` and `ttr sessions revoke <session-id>`. */
export async function runSessionsCommand(
  action: string | undefined,
  target: string | undefined,
  options: { config: CliConfig; json: boolean },
  deps: SessionsDeps = {}
) {
  const stdout = deps.stdout ?? process.stdout;
  if (!action || action === 'list') {
    const result = await listSessions(options.config, deps);
    stdout.write(
      options.json
        ? `${JSON.stringify(result, null, 2)}\n`
        : renderSessionTable(result.sessions, result.currentSessionId)
    );
    return;
  }

  if (action === 'revoke') {
    if (!target || !SESSION_ID_PATTERN.test(target)) {
      throw new Error(
        'Usage: ttr sessions revoke <session-id> (see ttr sessions list).'
      );
    }
    const result = await revokeSession(options.config, target, deps);
    stdout.write(
      options.json
        ? `${JSON.stringify(result, null, 2)}\n`
        : `Revoked CLI session ${result.sessionId}.\n`
    );
    return;
  }

  throw new Error('Usage: ttr sessions <list|revoke <session-id>>');
}
