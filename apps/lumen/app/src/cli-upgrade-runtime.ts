import { Database } from 'bun:sqlite';
import { realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { checkout, cliEntry, findInstance, instanceRuntime, readInstance, stopInstance, withInstanceLock, withUpgradeLock } from './cli-instance';
import { type UpgradeRunner, upgradeCommand } from './cli-upgrade';
import { refuseMissing } from './db/missing';
import { readSetting } from './db/store';
import { backUpDatabase, pruneUpgradeBackups, restoreUpgradeDatabase } from './db/upgrade-backup';
import { LumenError } from './errors';
import { Logger } from './logs/logger';
import { databasePath, ensurePrivateDir, logsPath } from './paths';
import { isServerUpgrade, reportUpgradeLaunchError, SERVER_UPGRADE_ENV, waitForUpgradeRequest } from './upgrade-launch';
import { redactStoredText } from './secrets/redact';

export function upgradeRuntime(home: string, env = process.env, logger?: Logger): UpgradeRunner {
  const childEnv: NodeJS.ProcessEnv = { ...env, LUMEN_HOME: home, LUMEN_UPGRADE_PARENT: String(process.pid) };
  delete childEnv[SERVER_UPGRADE_ENV];
  const git = (args: string[]) => Bun.spawnSync(['git', ...args], {
    cwd: checkout, stdin: 'inherit', stdout: 'pipe', stderr: 'pipe',
  });

  return {
    run(tool, args) {
      const result = tool === 'git'
        ? git(args)
        : Bun.spawnSync([process.execPath, ...args], {
          cwd: checkout, env: childEnv, stdin: 'inherit', stdout: 'pipe', stderr: 'pipe',
        });
      return { exitCode: result.exitCode, stdout: result.stdout.toString(), stderr: result.stderr.toString() };
    },
    lock(scope, action) {
      // Before anything is stopped or changed. Going back after a failed upgrade would remove what a lost database left beside it.
      if (scope === 'data') return withInstanceLock(home, async () => { refuseMissing(home); return action(); });
      const root = git(['rev-parse', '--show-toplevel']);
      if (!root.success || realpathSync(root.stdout.toString().trim()) !== realpathSync(checkout)) {
        throw new LumenError('upgrade_checkout', 500, 'Run the upgrade from a Git checkout of Lumen.');
      }
      const path = git(['rev-parse', '--git-path', 'lumen-upgrade.lock']);
      if (!path.success) throw new LumenError('upgrade_checkout', 500, 'Could not find the Git directory for this Lumen checkout.');
      return withUpgradeLock(resolve(checkout, path.stdout.toString().trim()), action);
    },
    findInstance: () => findInstance(home, checkout, instanceRuntime),
    stop: (instance) => stopInstance(home, checkout, instance, instanceRuntime),
    async restart(instance) {
      const args = [process.execPath, cliEntry, 'start', '--port', String(instance.port)];
      if (!instance.open) args.push('--no-open');
      const child = Bun.spawn(args, {
        cwd: checkout, detached: true, env: childEnv, stdio: ['ignore', 'ignore', 'ignore'],
      });
      const deadline = performance.now() + 10_000;
      let ready = false;
      try {
        // The new PID file is written after the listener and session are ready.
        while (performance.now() < deadline && child.exitCode === null && child.signalCode === null) {
          if (readInstance(home)?.pid === child.pid) {
            ready = true;
            child.unref();
            return;
          }
          await Bun.sleep(50);
        }
        throw new LumenError('upgrade_restart', 500, `Lumen could not restart on port ${instance.port}.`);
      } finally {
        if (child.exitCode === null && child.signalCode === null && !ready) {
          // This handle belongs to the process just started above.
          child.kill('SIGKILL');
          await child.exited;
        }
      }
    },
    backup: () => backUpDatabase(home),
    prune: (backup) => pruneUpgradeBackups(home, backup),
    restore: (backup) => restoreUpgradeDatabase(home, backup),
    beforeUpgrade: isServerUpgrade(env) ? waitForUpgradeRequest : undefined,
    report: (level, event, message, data) => logger?.log(level, 'upgrade', event, message, data),
    log: (message) => console.log(redactStoredText(message).replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, '')),
  };
}

function existingRetention(home: string) {
  let db: Database | undefined;
  try {
    // Upgrade logging must not migrate or seed the database before backup.
    db = new Database(databasePath(home), { readonly: true });
    return Number(readSetting(db, 'logs.retentionDays'));
  } catch {
    return 0;
  } finally {
    db?.close();
  }
}

export async function runUpgrade(home: string, args: string[]) {
  let logger: Logger | undefined;
  try {
    ensurePrivateDir(home);
    logger = new Logger(logsPath(home), { retentionDays: () => existingRetention(home) });
  } catch {
    // The updater handles errors from its own operations independently of logging.
  }
  try {
    await upgradeCommand(args, upgradeRuntime(home, process.env, logger));
  } catch (error) {
    reportUpgradeLaunchError(error);
    throw error;
  } finally {
    logger?.close();
  }
}
