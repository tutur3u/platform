import { parseArgs } from 'node:util';
import { type Instance, cliEntry } from './cli-instance';
import { LumenError } from './errors';
import type { LogLevel } from './logs/logger';

type Tool = 'git' | 'bun';
export type CommandResult = { exitCode: number | null; stdout: string; stderr: string };

export interface UpgradeRunner {
  run(tool: Tool, args: string[]): CommandResult | Promise<CommandResult>;
  lock<T>(scope: 'checkout' | 'data', action: () => Promise<T>): Promise<T>;
  findInstance(): Instance | null;
  stop(instance: Instance): Promise<void>;
  restart(instance: Instance): Promise<void>;
  backup(): string | null;
  prune(backup: string): void;
  restore(backup: string | null): void;
  log(message: string): void;
  report?(level: LogLevel, event: string, message: string, data?: Record<string, unknown>): void;
  beforeUpgrade?(): Promise<void>;
}

const INSTALL = ['install', '--frozen-lockfile', '--ignore-scripts', '--production'];
const STATUS = ['status', '--porcelain=v1', '--untracked-files=all', '--ignore-submodules=none'];

type CommandRunner = Pick<UpgradeRunner, 'run'>;

async function command(run: CommandRunner, step: string, tool: Tool, ...args: string[]) {
  const result = await run.run(tool, args);
  if (result.exitCode !== 0) {
    const detail = tool === 'bun' ? result.stderr.trim() : '';
    throw new LumenError('upgrade_command_failed', 500, `${step} failed${detail ? ': ' + detail : '.'}`);
  }
  return result.stdout.trim();
}

async function requireCleanMain(run: CommandRunner) {
  if (await command(run, 'Reading the branch', 'git', 'branch', '--show-current') !== 'main') {
    throw new LumenError('upgrade_branch', 409, 'Switch to the main branch before upgrading Lumen.');
  }
  if (await command(run, 'Checking the working tree', 'git', ...STATUS)) {
    throw new LumenError('upgrade_dirty', 409, 'The checkout has tracked changes or untracked files. Commit or move them before upgrading Lumen.');
  }
}

async function revision(run: CommandRunner, ref: string) {
  const sha = await command(run, `Reading ${ref}`, 'git', 'rev-parse', '--verify', ref);
  if (!/^[0-9a-f]{40}(?:[0-9a-f]{24})?$/.test(sha)) {
    throw new LumenError('upgrade_revision', 500, `Git did not return a commit for ${ref}.`);
  }
  return sha;
}

async function countChanges(run: CommandRunner, previous: string, target: string) {
  const counts = await command(run, 'Comparing commits', 'git', 'rev-list', '--left-right', '--count', `${previous}...${target}`);
  const match = /^(\d+)\s+(\d+)$/.exec(counts);
  if (!match) throw new LumenError('upgrade_revision', 500, 'Git did not return the commit counts.');
  return { local: Number(match[1]), incoming: Number(match[2]) };
}

async function fetchMain(run: CommandRunner) {
  await command(run, 'Fetching origin/main', 'git', 'fetch', 'origin', 'main');
  return revision(run, 'refs/remotes/origin/main');
}

export function readCurrentCommit(run: CommandRunner) {
  return revision(run, 'HEAD');
}

export async function checkForUpdate(run: CommandRunner, current = 'HEAD') {
  const target = await fetchMain(run);
  return (await countChanges(run, current, target)).incoming;
}

const errorCode = (error: unknown) => error instanceof LumenError ? error.code : 'upgrade_failed';

const detail = (error: unknown) => error instanceof LumenError
  ? (error.detail ?? error.code)
  : error instanceof Error ? error.message : 'Unknown error';

async function apply(
  run: UpgradeRunner,
  previous: string,
  target: string,
  options: { restart: boolean; open: boolean }
) {
  const instance = run.findInstance();
  if (instance) {
    await run.stop(instance);
    run.log('Stopped Lumen.');
    run.report?.('info', 'stop', 'Stopped Lumen');
  }

  const restart = instance && options.restart ? { ...instance, open: options.open && instance.open } : null;
  let backup: string | null | undefined;
  let migrationStarted = false;
  try {
    // Use the commit that was fetched and printed, even if another fetch moves
    // the remote-tracking ref while the upgrade is running.
    await requireCleanMain(run);
    if (await readCurrentCommit(run) !== previous) {
      throw new LumenError('upgrade_checkout_changed', 409, 'The checkout moved during the upgrade.');
    }
    run.report?.('info', 'fast_forward', 'Fast-forwarding main', { previous, target });
    await command(run, 'Fast-forwarding main', 'git', 'merge', '--ff-only', '--no-overwrite-ignore', target);
    run.report?.('info', 'install', 'Installing dependencies');
    await command(run, 'Installing dependencies', 'bun', ...INSTALL);
    run.log('Installed dependencies.');

    backup = run.backup();
    if (backup) {
      run.log(`Backed up the database to ${backup}`);
      run.prune(backup);
      run.report?.('info', 'backup', 'Backed up the database');
    }
    migrationStarted = true;
    run.report?.('info', 'migrate', 'Migrating the database');
    await command(run, 'Migrating the database', 'bun', cliEntry, 'setup');
    run.log('Database is ready.');

    if (restart) {
      await run.restart(restart);
      run.report?.('info', 'restart', 'Restarted Lumen', { port: restart.port });
      run.log(`Restarted Lumen on port ${restart.port}.`);
    }
    run.log(`Upgraded Lumen to ${target.slice(0, 12)}.`);
    run.report?.('info', 'complete', 'Upgrade completed', { target });
  } catch (error) {
    run.log(`Upgrade failed. ${detail(error)}`);
    run.report?.('error', 'rollback_started', 'Rolling back the upgrade', { errorCode: errorCode(error) });
    let complete = true;
    const undo = async (label: string, action: () => unknown) => {
      try {
        await action();
        run.log(`Rollback: ${label}.`);
        return true;
      } catch (failure) {
        complete = false;
        run.log(`Rollback failed: ${label}. ${detail(failure)}`);
        return false;
      }
    };
    const checkoutRestored = await undo('restored the original commit', async () => {
      // A new edit or an unrelated checkout change must survive even if it
      // happens after the first preflight.
      await requireCleanMain(run);
      const head = await readCurrentCommit(run);
      if (head !== previous && head !== target) {
        throw new LumenError('upgrade_checkout_changed', 409, 'The checkout moved during the upgrade.');
      }
      await command(run, 'Restoring the original commit', 'git', 'reset', '--hard', previous);
    });
    if (checkoutRestored) {
      await undo('reinstalled the original dependencies', () => command(run, 'Reinstalling dependencies', 'bun', ...INSTALL));
    }
    if (migrationStarted && backup !== undefined) {
      const snapshot = backup;
      await undo(snapshot ? `restored the database from ${snapshot}` : 'removed the new database', () => {
        if (run.findInstance()) throw new LumenError('upgrade_database_busy', 409, 'Stop Lumen before restoring the database.');
        run.restore(snapshot);
      });
    }
    if (complete && restart) {
      await undo(`restarted Lumen on port ${restart.port}`, () => run.restart(restart));
    }
    run.report?.(complete ? 'warn' : 'error', 'rollback_finished', 'Upgrade rollback finished', { complete });
    throw new LumenError('upgrade_failed', 500, complete ? 'Upgrade failed. Rollback completed.' : 'Upgrade failed. Rollback is incomplete.');
  }
}

export async function upgradeCommand(args: string[], run: UpgradeRunner) {
  try {
    await executeUpgrade(args, run);
  } catch (error) {
    run.report?.('error', 'failed', 'Upgrade failed', { errorCode: errorCode(error) });
    throw error;
  }
}

async function executeUpgrade(args: string[], run: UpgradeRunner) {
  const { values } = parseArgs({
    args,
    options: {
      check: { type: 'boolean' },
      'no-open': { type: 'boolean' },
      'no-restart': { type: 'boolean' },
    },
  });
  if (values.check) {
    run.report?.('info', 'check_started', 'Checking for updates');
    const incoming = await checkForUpdate(run);
    run.log(incoming ? `Update available: ${incoming} commits` : 'Up to date');
    run.report?.('info', 'check_finished', 'Update check completed', { available: incoming });
    return;
  }

  run.report?.('info', 'started', 'Starting upgrade');
  if (!run.beforeUpgrade) await requireCleanMain(run);
  await run.lock('checkout', async () => {
    await requireCleanMain(run);
    const previous = await readCurrentCommit(run);
    await run.beforeUpgrade?.();
    run.report?.('info', 'fetch', 'Checking origin/main');
    const target = await fetchMain(run);
    const { local, incoming } = await countChanges(run, previous, target);
    if (local) {
      throw new LumenError('upgrade_not_fast_forward', 409, 'Local main has commits outside origin/main and cannot fast-forward.');
    }
    if (!incoming) {
      run.log('Up to date');
      run.report?.('info', 'up_to_date', 'Lumen is up to date');
      return;
    }

    const subjects = await command(run, 'Reading update subjects', 'git', 'log', '--format=%s', `${previous}..${target}`);
    run.log('Incoming commits:');
    for (const subject of subjects.split('\n')) run.log(`  ${subject}`);
    await run.lock('data', () => apply(run, previous, target, { restart: !values['no-restart'], open: !values['no-open'] }));
  });
}
