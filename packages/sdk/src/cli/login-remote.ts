import { type ChildProcess, spawn as nodeSpawn } from 'node:child_process';
import { type FlagValue, getFlag } from './args';
import { getLocalSessionLabel } from './auth';
import {
  type CliSessionFetchDeps,
  cliSessionFetch,
  readCliApiError,
} from './cli-session-api';
import type { CliConfig } from './config';

/**
 * `[user@]host` or an ssh alias. The first character is alphanumeric or `_`
 * so the value can never be read as an ssh option, and `--` still ends
 * option parsing before it.
 */
const DESTINATION_PATTERN =
  /^(?:[A-Za-z0-9_][A-Za-z0-9._-]{0,63}@)?([A-Za-z0-9][A-Za-z0-9._-]{0,252})$/u;
const REMOTE_TTR_PATTERN = /^[A-Za-z0-9_~./-]{1,256}$/u;
const BASE_URL_PATTERN =
  /^https?:\/\/[A-Za-z0-9.-]+(?::\d{1,5})?(?:\/[A-Za-z0-9._~/-]*)?$/u;
const MIN_TTL_SECONDS = 10;
const MAX_TTL_SECONDS = 120;

export type RemoteLoginDeps = CliSessionFetchDeps & {
  hostname?: () => string;
  spawn?: typeof nodeSpawn;
  stdout?: Pick<NodeJS.WriteStream, 'write'>;
};

export function parseRemoteDestination(value: string | undefined) {
  const match = value ? DESTINATION_PATTERN.exec(value) : null;
  if (!value || !match?.[1]) {
    throw new Error(
      'Pass an ssh alias or [user@]host made of letters, digits, ".", "_" and "-".'
    );
  }
  return { destination: value, host: match[1] };
}

export function parseRemoteTtl(flags: Record<string, FlagValue>) {
  const raw = flags.ttl;
  if (raw === undefined) return MAX_TTL_SECONDS;
  const ttl = typeof raw === 'string' && /^\d+$/u.test(raw) ? Number(raw) : NaN;
  if (
    !Number.isInteger(ttl) ||
    ttl < MIN_TTL_SECONDS ||
    ttl > MAX_TTL_SECONDS
  ) {
    throw new Error(
      `--ttl takes whole seconds from ${MIN_TTL_SECONDS} to ${MAX_TTL_SECONDS}.`
    );
  }
  return ttl;
}

function shellQuote(value: string) {
  return `'${value.replaceAll("'", `'\\''`)}'`;
}

/** The fixed remote command; the token is never part of it. */
export function buildRemoteLoginCommand(
  baseUrl: string,
  remoteTtr = 'ttr'
): string {
  if (!REMOTE_TTR_PATTERN.test(remoteTtr) || remoteTtr.startsWith('-')) {
    throw new Error('--remote-ttr must be a plain executable path.');
  }
  if (!BASE_URL_PATTERN.test(baseUrl)) {
    throw new Error('The saved base URL cannot be passed to the remote host.');
  }
  return [
    shellQuote(remoteTtr),
    'login',
    '--token',
    '-',
    '--base-url',
    shellQuote(baseUrl),
  ].join(' ');
}

async function mintRemoteLoginToken(
  config: CliConfig,
  input: { host: string; label: string; ttlSeconds: number },
  deps: CliSessionFetchDeps
) {
  const response = await cliSessionFetch(
    config,
    '/api/cli/auth/remote/token',
    (session) => ({
      body: JSON.stringify({ ...input, refreshToken: session.refreshToken }),
      headers: { 'Content-Type': 'application/json' },
      method: 'POST',
    }),
    deps
  );
  if (!response.ok) {
    const { message } = await readCliApiError(
      response,
      `Remote login token request failed: ${response.status}`
    );
    throw new Error(message);
  }
  const body = (await response.json()) as {
    expiresAt?: unknown;
    label?: unknown;
    token?: unknown;
  };
  if (typeof body.token !== 'string' || !body.token.startsWith('ttr_rlt_')) {
    throw new Error('Remote login token request returned no token.');
  }
  return {
    label: typeof body.label === 'string' ? body.label : input.label,
    token: body.token,
  };
}

function waitForExit(child: ChildProcess) {
  return new Promise<number | null>((resolve, reject) => {
    child.once('error', reject);
    child.once('close', (code) => resolve(code));
  });
}

/**
 * `ttr login remote <host>`: mints a single-use token with this session and
 * pipes it over ssh stdin to `ttr login --token -` on the host, which
 * exchanges it for that host's own session. The token never appears in
 * argv, the environment or any output on either machine.
 */
export async function loginRemote(
  positionals: string[],
  flags: Record<string, FlagValue>,
  config: CliConfig,
  deps: RemoteLoginDeps = {}
) {
  const { destination, host } = parseRemoteDestination(positionals[2]);
  const ttlSeconds = parseRemoteTtl(flags);
  const remoteCommand = buildRemoteLoginCommand(
    config.baseUrl,
    getFlag(flags, 'remote-ttr') ?? 'ttr'
  );
  const label =
    getFlag(flags, 'label')?.trim() ||
    `${host} via ${getLocalSessionLabel(deps.hostname)}`;
  if (label.length > 120 || !/^[\x20-\x7E]+$/u.test(label)) {
    throw new Error('--label takes up to 120 printable ASCII characters.');
  }

  const minted = await mintRemoteLoginToken(
    config,
    { host, label, ttlSeconds },
    deps
  );

  const stdout = deps.stdout ?? process.stdout;
  stdout.write(`Signing in ${destination} as "${minted.label}"...\n`);
  const child = (deps.spawn ?? nodeSpawn)(
    'ssh',
    ['-T', '--', destination, remoteCommand],
    { stdio: ['pipe', 'inherit', 'inherit'] }
  );
  const exited = waitForExit(child);
  // A closed pipe surfaces through the exit code, never with the token.
  child.stdin?.on('error', () => undefined);
  child.stdin?.end(`${minted.token}\n`);

  const code = await exited;
  if (code !== 0) {
    throw new Error(
      `Remote login on ${destination} failed (ssh exit ${code ?? 'signal'}). The unused token expires within ${ttlSeconds}s.`
    );
  }
  stdout.write(`Remote login on ${destination} complete.\n`);
}
