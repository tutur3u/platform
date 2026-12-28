import { realpathSync } from 'node:fs';
import { checkout } from '../cli-instance';
import { type CommandResult, checkForUpdate, readCurrentCommit } from '../cli-upgrade';
import { LumenError } from '../errors';
import { refuseOffline } from '../net/offline';
import { launchUpgrade } from '../upgrade-launch';
import type { Route } from './router';

const CHECK_INTERVAL = 10 * 60 * 1000;
const CHECK_TIMEOUT = 20_000;

export interface UpdateRunner {
  isCheckout(signal: AbortSignal): boolean | Promise<boolean>;
  git(args: string[], signal: AbortSignal): CommandResult | Promise<CommandResult>;
  start(): void | Promise<void>;
}

interface UpdateRoutesOptions {
  autoCheck?: () => boolean;
  now?: () => number;
  monotonic?: () => number;
  timeoutMs?: number;
}

interface UpdateStatus {
  current: string;
  checkedAt: number;
  available: number | null;
  error?: string;
}

export function updateRuntime(home: string): UpdateRunner {
  const git = async (args: string[], signal: AbortSignal) => {
    signal.throwIfAborted();
    const child = Bun.spawn(['git', ...args], {
      cwd: checkout,
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
      stdin: 'ignore',
      stdout: 'pipe',
      stderr: 'ignore',
      detached: true,
    });
    const abort = () => {
      if (child.exitCode !== null || child.signalCode !== null) return;
      try {
        // Stop Git and any SSH or HTTPS helper in its process group.
        process.kill(-child.pid, 'SIGKILL');
      } catch {
        child.kill('SIGKILL');
      }
    };
    signal.addEventListener('abort', abort, { once: true });
    try {
      const [exitCode, stdout] = await Promise.all([child.exited, new Response(child.stdout).text()]);
      return { exitCode, stdout, stderr: '' };
    } finally {
      signal.removeEventListener('abort', abort);
    }
  };
  return {
    git,
    async isCheckout(signal) {
      const root = await git(['rev-parse', '--show-toplevel'], signal);
      return root.exitCode === 0 && realpathSync(root.stdout.trim()) === realpathSync(checkout);
    },
    start: () => launchUpgrade(home),
  };
}

export function updateRoutes(runner: UpdateRunner, options: UpdateRoutesOptions = {}): Route[] {
  const now = options.now ?? Date.now;
  const monotonic = options.monotonic ?? (() => performance.now());
  const timeoutMs = options.timeoutMs ?? CHECK_TIMEOUT;
  let expires: number | undefined;
  let cached: Promise<UpdateStatus> | undefined;
  let launching = false;

  async function checkStatus(): Promise<UpdateStatus> {
    const controller = new AbortController();
    const timeoutError = new LumenError('upgrade_timeout', 504);
    let timer: ReturnType<typeof setTimeout> | undefined;
    let current = '';
    try {
      refuseOffline();
      const check = async () => {
        if (!await runner.isCheckout(controller.signal)) throw new LumenError('upgrade_checkout');
        const git = { run: (_tool: 'git' | 'bun', args: string[]) => runner.git(args, controller.signal) };
        current = await readCurrentCommit(git);
        return checkForUpdate(git, current);
      };
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          controller.abort(timeoutError);
          reject(timeoutError);
        }, timeoutMs);
      });
      const available = await Promise.race([check(), timeout]);
      return { current, checkedAt: now(), available };
    } catch (error) {
      const code = error instanceof LumenError ? error.code : 'upgrade_check_failed';
      return { current, checkedAt: now(), available: null, error: controller.signal.aborted ? timeoutError.code : code };
    } finally {
      clearTimeout(timer);
    }
  }

  return [
    {
      method: 'GET',
      path: '/api/update/status',
      handle: ({ query }) => {
        // An older tab can still have its interval armed after the user opts out.
        if (query.has('auto') && !options.autoCheck?.()) {
          return { current: '', checkedAt: null, available: null, skipped: true };
        }
        if (cached && (expires === undefined || monotonic() < expires)) return cached;
        expires = undefined;
        cached = checkStatus().then((status) => {
          expires = monotonic() + CHECK_INTERVAL;
          return status;
        });
        return cached;
      },
    },
    {
      method: 'POST',
      path: '/api/update/run',
      optionalBody: true,
      handle: async ({ body }) => {
        if (Object.keys(body).length) throw new LumenError('invalid_request');
        refuseOffline();
        if (launching) throw new LumenError('upgrade_busy', 409);
        launching = true;
        try {
          await runner.start();
          return { started: true };
        } finally {
          launching = false;
        }
      },
    },
  ];
}
