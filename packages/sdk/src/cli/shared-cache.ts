import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir, hostname as machineHostname } from 'node:os';
import { join } from 'node:path';
import { type ParseArgsConfig, parseArgs } from 'node:util';
import { checkHostId, checkRefusal } from './check-command';
import { CLI_EXIT, CliError } from './cli-contracts';
import { createCredentialStore } from './credential-store';
import {
  CacheUnusableError,
  fetchMainResults,
  type MachineToken,
  type MainResults,
} from './shared-cache-snapshot';
import { fetchMainStop, type MainStop } from './shared-cache-stop';

const KEY = { family: 'turbo-cache', env: 'prod' } as const;
const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_DAYS = 90;
const CHECK_SCRIPT = join('scripts', 'ci', 'turbo-machine-check.js');

export const SHARED_CACHE_HELP = `Shared Type Check cache. Off by default.

Usage:
  ttr cache on --token-stdin --expires <YYYY-MM-DD>
  ttr cache off
  ttr cache status [--json]
  ttr cache type-check [--compare]

\`on\` reads this machine's own access token from stdin: the client ID, a line
break, then the client secret. A token may last 90 days at most.
\`type-check\` skips workspaces that main has already passed with the same code
and tools. It never counts for a landing, a release or a review. If anything is
unclear, everything runs. Macs do not reuse results.
\`--compare\` runs everything and records where this machine and main differ.
`;

type Store = Pick<
  ReturnType<typeof createCredentialStore>,
  'delete' | 'get' | 'set'
>;

export interface SharedCacheDeps {
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  fetchResults?: (token: MachineToken) => Promise<MainResults>;
  fetchStop?: () => Promise<MainStop>;
  homeDir?: string;
  hostname?: string;
  now?: () => number;
  platform?: NodeJS.Platform;
  readStdin?: () => Promise<string>;
  spawn?: (
    command: string,
    args: string[],
    options: { cwd: string; env: NodeJS.ProcessEnv; input?: string }
  ) => number;
  store?: Store;
  write?: (text: string) => void;
}

function usageError(message: string) {
  return new CliError({
    code: 'INVALID_USAGE',
    exitCode: CLI_EXIT.usage,
    hint: 'Run ttr cache --help.',
    message,
  });
}

async function readAllStdin() {
  if (process.stdin.isTTY)
    throw usageError('Pipe the token to stdin so that it is never shown.');
  let text = '';
  for await (const chunk of process.stdin) {
    text += chunk;
    if (text.length > 4096) throw usageError('The token is too long.');
  }
  return text;
}

export function parseToken(text: string): MachineToken {
  const [id = '', secret = '', ...rest] = text.trim().split(/\r?\n/u);
  // The message never repeats what was read.
  if (
    rest.length ||
    !/^[\w-]{16,128}\.access$/u.test(id) ||
    !/^[\w-]{32,128}$/u.test(secret)
  )
    throw usageError('Expected the client ID and the client secret.');
  return { id, secret };
}

function parseExpiry(value: string | undefined, now: number) {
  const end = Date.parse(`${value}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(value ?? '') || Number.isNaN(end))
    throw usageError('Pass the token end date as --expires YYYY-MM-DD.');
  if (end <= now) throw usageError('The token has already ended.');
  if (end > now + MAX_DAYS * DAY_MS)
    throw usageError(`A token may last ${MAX_DAYS} days at most.`);
  return new Date(end).toISOString();
}

function runChild(
  command: string,
  args: string[],
  options: { cwd: string; env: NodeJS.ProcessEnv; input?: string }
) {
  const { input, ...rest } = options;
  const result = spawnSync(command, args, {
    ...rest,
    input,
    stdio: [input === undefined ? 'inherit' : 'pipe', 'inherit', 'inherit'],
  });
  return result.status ?? 1;
}

type State =
  | { on: false }
  | {
      on: true;
      expiresAt: string;
      token: MachineToken | null;
      reason?: string;
    };

async function readState(store: Store, now: number): Promise<State> {
  const record = await store.get(KEY);
  if (!record) return { on: false };
  const expiresAt = record.expiresAt ?? '';
  const end = Date.parse(expiresAt);
  if (!(end > now))
    return { on: true, expiresAt, token: null, reason: 'the token has ended' };
  try {
    const { id, secret } = JSON.parse(record.secret);
    return { on: true, expiresAt, token: parseToken(`${id}\n${secret}`) };
  } catch {
    // The original error could repeat part of the token.
    return {
      on: true,
      expiresAt,
      token: null,
      reason: 'the stored token is not readable',
    };
  }
}

export async function runSharedCacheCommand(
  argv: string[],
  deps: SharedCacheDeps = {}
): Promise<number> {
  const env = deps.env ?? process.env;
  const now = deps.now ?? Date.now;
  const platform = deps.platform ?? process.platform;
  const homeDir = deps.homeDir ?? homedir();
  const store = deps.store ?? createCredentialStore({ homeDir, platform });
  const write = deps.write ?? ((text) => process.stdout.write(text));
  const fetchResults = deps.fetchResults ?? fetchMainResults;
  const [action, ...rest] = argv;

  if (!action || action === 'help' || argv.includes('--help')) {
    write(SHARED_CACHE_HELP);
    return 0;
  }
  const accepted: Record<string, ParseArgsConfig['options']> = {
    on: { expires: { type: 'string' }, 'token-stdin': { type: 'boolean' } },
    status: { json: { type: 'boolean' } },
    'type-check': { compare: { type: 'boolean' } },
  };
  let flags: Record<string, unknown>;
  try {
    const options = accepted[action] ?? {};
    flags = parseArgs({ args: rest, strict: true, options }).values;
  } catch {
    // Node's message repeats the argument, which could be a pasted token.
    throw usageError(`Unknown option for ttr cache ${action}.`);
  }

  switch (action) {
    case 'on': {
      if (platform !== 'darwin' && platform !== 'linux')
        throw usageError('The shared cache supports macOS and Linux.');
      if (!flags['token-stdin'])
        throw usageError('Pass the token through stdin with --token-stdin.');
      const expiresAt = parseExpiry(flags.expires as string | undefined, now());
      const token = parseToken(await (deps.readStdin ?? readAllStdin)());
      await store.set({
        ...KEY,
        // A server has no unlocked keyring, so Linux uses a file that only its
        // owner can read. On a Mac only the Keychain is accepted.
        backend: platform === 'darwin' ? 'keychain' : 'file',
        expiresAt,
        scopes: ['type-check:read'],
        secret: JSON.stringify(token),
      });
      write(`Shared cache: on until ${expiresAt.slice(0, 10)}.\n`);
      write('Check it with: ttr cache status\n');
      return 0;
    }

    case 'off': {
      const removed = await store.delete(KEY);
      write(
        removed
          ? 'Shared cache: off. The token was removed from this machine.\n'
          : 'Shared cache: already off.\n'
      );
      return 0;
    }

    case 'status': {
      const state = await readState(store, now());
      let reason = state.on ? state.reason : 'it was not turned on';
      let results: MainResults | undefined;
      if (state.on && state.token) {
        try {
          results = await fetchResults(state.token);
          if (!Object.keys(results.results).length)
            reason = 'main has no results for machines';
          else if (platform !== 'linux')
            reason = 'only Linux machines reuse results';
        } catch (error) {
          if (!(error instanceof CacheUnusableError)) throw error;
          reason = error.message;
        }
      }
      // Asked even if the service refused, because only GitHub names the run.
      const stop = state.on
        ? await (deps.fetchStop ?? fetchMainStop)()
        : undefined;
      if (stop?.state === 'stopped')
        reason = `main has stopped all reuse, see run ${stop.run}`;
      else if (stop?.state === 'unknown')
        reason ??= `main's stop could not be checked: ${stop.reason}`;
      if (flags.json) {
        write(
          `${JSON.stringify({
            on: state.on,
            usable: !reason,
            reason: reason ?? null,
            expiresAt: state.on ? state.expiresAt : null,
            commit: results?.commit ?? null,
            stoppedByRun: stop?.state === 'stopped' ? stop.run : null,
            workspaces: results ? Object.keys(results.results).length : 0,
          })}\n`
        );
        return 0;
      }
      write(`Shared cache: ${state.on ? 'on' : 'off'}\n`);
      if (state.on)
        write(`Token ends: ${state.expiresAt.slice(0, 10) || 'unknown'}\n`);
      if (results) write(`Newest results of main: ${results.commit}\n`);
      write(
        reason ? `Not used: ${reason}.\n` : 'Used by: ttr cache type-check\n'
      );
      return 0;
    }

    case 'type-check': {
      const refusal = checkRefusal({
        hostname: deps.hostname ?? machineHostname(),
        hostId: checkHostId(undefined, env),
      });
      if (refusal)
        throw new CliError({
          code: 'HOST_REFUSED',
          exitCode: CLI_EXIT.policy,
          message: `Type Check does not run on the M4 hub (${refusal}).`,
        });
      const cwd = deps.cwd ?? process.cwd();
      const spawn = deps.spawn ?? runChild;
      const everything = (reason: string) => {
        write(`Checking everything: ${reason}.\n`);
        return spawn('bun', ['type-check'], { cwd, env });
      };
      if (env.CI || env.GITHUB_ACTIONS)
        return everything('CI does not use this cache');
      if (!existsSync(join(cwd, CHECK_SCRIPT)))
        return everything('this folder has no support for the cache');
      if (platform !== 'linux' && !flags.compare)
        return everything('only Linux machines reuse results');
      let results: MainResults;
      try {
        const state = await readState(store, now());
        if (!state.on) return everything('the shared cache is off');
        if (!state.token) return everything(state.reason ?? 'no token');
        results = await fetchResults(state.token);
      } catch (error) {
        return everything(
          error instanceof CacheUnusableError
            ? error.message
            : 'the stored token could not be read'
        );
      }
      const { TTR_CACHE_COMPARE_LOG: _ignored, ...childEnv } = env;
      // The child gets the verified results only. The token stays here.
      return spawn('node', [CHECK_SCRIPT], {
        cwd,
        env: flags.compare
          ? {
              ...childEnv,
              TTR_CACHE_COMPARE_LOG: join(
                homeDir,
                '.tuturuuu',
                'shared-cache-comparisons.jsonl'
              ),
            }
          : childEnv,
        input: JSON.stringify({
          commit: results.commit,
          results: results.results,
          run: results.run,
        }),
      });
    }

    default:
      throw usageError(`Unknown command: ttr cache ${action}.`);
  }
}
