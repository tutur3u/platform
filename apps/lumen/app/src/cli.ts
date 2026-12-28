#!/usr/bin/env bun
// First of all, so that nothing read after it can hold an open way out.
import { refuseOffline } from './net/offline';
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { windowsUpdate } from './update/windows';
import { binaryUpdate } from './binary-update';
import { standalone } from './standalone';
import { openApp, VERSION } from './app';
import {
  checkout, cliEntry, isUpgradeChild, processStartedAt, removeInstance, withInstanceLock, writeInstance,
} from './cli-instance';
import { keysCommand } from './cli-keys';
import { mcpCommand } from './mcp/server';
import { readDocument } from './data/document-child';
import { READ_COMMAND } from './data/text-extract';
import { logsCommand } from './cli-logs';
import { runUpgrade } from './cli-upgrade-runtime';
import { missingExit, missingWords, refuseMissing } from './db/missing';
import { desktopCommand, skipAutoInstall } from './desktop/install';
import { GUARD_COMMAND, guardService } from './desktop/guardian';
import { desktopRuntime } from './desktop/runtime';
import { prepareDesktopNotice } from './server/desktop-routes';
import { openBrowser, reopen, sessionLink, startArguments } from './desktop/open';
import { windowsProcess, windowsStartScript } from './desktop/windows-runtime';
import { EXPORT_FORMATS, exportCollection } from './domain/export';
import { LIMITS } from './domain/fields';
import { LumenError } from './errors';
import { checkData } from './db/preflight';
import { databasePath, lumenHome } from './paths';
import { UNLOCK_COMMAND, unlockKeychain, useQuietKeychain } from './secrets/mac-keychain';
import { redactStoredText } from './secrets/redact';
import { keychainMode } from './secrets/store';
import { buildAssets } from './server/assets';
import { startServer } from './server/server';
import { newSessionToken, saveSessionToken } from './server/token';

const DEFAULT_PORT = 4747;
const invocation = standalone ? (process.platform === 'win32' ? 'lumen' : '~/.local/bin/lumen') : 'bun run lumen';

const HELP = `Lumen ${VERSION}

Usage: ${invocation} <command>

  setup                         create the local database
  --version                     print the installed version
  start [--port N] [--no-open]  run Lumen and open it in your browser
${standalone ? '  update [--check]              check or install the latest standalone release' :
  '  desktop install|remove         manage the desktop launcher and lumen://open\n  upgrade [--check] [--no-restart] [--no-open]  update Lumen from origin/main'}
  mcp [--project ID] [--allow-write] [--allow-provider]
                                connect a local MCP client via stdio (read-only by default)
  keys                          manage your AI provider keys
  collections                   list your collections
  export <collection-id> [--format json|csv] [--out FILE]
  logs [--level L] [--source S] [--search Q] [--limit N] [--follow] [--json]

Data is stored in ~/.lumen (set LUMEN_HOME to change it).`;

// An upgrade owns the data folder until migration and any rollback are done.
async function withAppData<T>(home: string, action: (upgrading: boolean) => T | Promise<T>) {
  keychainMode();
  const enter = (upgrading: boolean) => {
    refuseMissing(home);
    checkData(databasePath(home), true, false, () => {}, false);
    return action(upgrading);
  };
  if (isUpgradeChild(home)) return enter(true);
  return withInstanceLock(home, async () => enter(false), true);
}

function setup(home: string, upgrading: boolean) {
  const app = openApp(home);
  try {
    prepareDesktopNotice(app.store, upgrading, skipAutoInstall(process.env, process.platform),
      existsSync(join(home, 'desktop-' + process.platform + '.json')));
  } finally {
    app.close();
  }
  console.log(`Lumen is ready. Your data lives in ${databasePath(home)}`);
}

async function start(home: string, input: string[]) {
  const { args, desktop } = startArguments(input);
  const { values } = parseArgs({
    args,
    options: { port: { type: 'string' }, 'no-open': { type: 'boolean' } },
  });
  const port = values.port === undefined ? DEFAULT_PORT : Number(values.port);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new LumenError('invalid_port', 400, 'Port must be a number from 0 to 65535');
  }
  // Give manual Windows starts the same absolute entry point as shortcuts.
  if (!standalone && process.platform === 'win32') {
    const script = windowsStartScript(windowsProcess(process.pid)?.command ?? '');
    if (!script) throw new LumenError('upgrade_pid_lookup', 500, 'Cannot identify the Windows entry point.');
    if (!/^[a-z]:[\\/]/i.test(script)) {
      if (process.env.LUMEN_ABSOLUTE_START) throw new LumenError('invalid_entry', 500);
      const child = Bun.spawn([process.execPath, cliEntry, 'start', ...args, ...(desktop ? ['--desktop'] : [])], {
        cwd: checkout, env: { ...process.env, LUMEN_ABSOLUTE_START: '1' }, stdio: ['inherit', 'inherit', 'inherit'],
      });
      process.exitCode = await child.exited;
      return;
    }
  }
  return withAppData(home, async (upgrading) => {
    if (reopen(home, desktop)) return;
    const startedAt = processStartedAt(process.pid);
    if (!startedAt) throw new LumenError('pid_start_time', 500, 'Could not read Lumen’s process start time.');
    useQuietKeychain();
    const app = openApp(home, { autopilot: true, samples: buildAssets, desktop: standalone ? undefined : desktopRuntime(home, port) });
    let server: ReturnType<typeof startServer> | undefined;
    try {
      const assets = await buildAssets();
      const token = newSessionToken();
      try {
        server = startServer({ port, token, routes: app.routes, assets, rootProjectId: app.rootProjectId, startPath: app.startPath, logger: app.logger });
      } catch {
        throw new LumenError('port_in_use', 409, `Port ${port} is busy. Try: ${invocation} start --port ${port + 1}`);
      }
      // Written only once the port is ours.
      saveSessionToken(home, token);
      const actualPort = server.port;
      if (!actualPort) throw new LumenError('port_unavailable', 500, 'Could not read the port Lumen is listening on.');
      const url = sessionLink(actualPort, token);
      const instance = { pid: process.pid, port: actualPort, open: !values['no-open'], startedAt };
      if (instance.open && (process.stdout.isTTY || upgrading || desktop)) openBrowser(home, url);
      writeInstance(home, instance);
      if (!desktop) console.log(`Lumen is running. Open this link:\n\n  ${url}\n\nPress Ctrl+C to stop.`);

      const stop = () => {
        server?.stop(true);
        app.close();
        removeInstance(home, instance);
        process.exit(0);
      };
      process.on('SIGINT', stop);
      process.on('SIGTERM', stop);
    } catch (error) {
      server?.stop(true);
      app.close();
      throw error;
    }
  });
}

/** For commands that work on the first project. None of them turns to another one by itself. */
function openFirst(home: string) {
  const app = openApp(home);
  if (!app.firstDeleted()) {
    app.keepFirst();
    return app;
  }
  app.close();
  throw new LumenError('workspace_deleted', 410, 'This command uses the first project, which is in Recently deleted. Restore it in Settings, under Workspaces.');
}

function listCollections(home: string) {
  const { store, close } = openFirst(home);
  for (const item of store.listCollections()) {
    console.log(`${item.id}  ${item.name}  (${item.count})`);
  }
  close();
}

function exportCommand(home: string, args: string[]) {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: { format: { type: 'string', default: 'json' }, out: { type: 'string' } },
  });
  const format = EXPORT_FORMATS.find((item) => item === values.format);
  const id = positionals[0];
  if (!format || !id) {
    throw new LumenError('usage', 400, `${invocation} export <collection-id> [--format json|csv] [--out FILE]`);
  }
  const { store, close } = openFirst(home);
  const collection = store.getCollection(id);
  const { records } = store.listRecords(id, { limit: LIMITS.records });
  const content = exportCollection(collection, records, format);
  if (values.out) writeFileSync(values.out, content);
  else process.stdout.write(content);
  close();
}

async function main() {
  // Everything Lumen creates is private to its owner.
  process.umask(0o077);
  const [command = 'help', ...args] = process.argv.slice(2);
  if (standalone && command === UNLOCK_COMMAND) return process.exit(unlockKeychain() ? 0 : 1);
  if (standalone && command === READ_COMMAND) return readDocument(args);
  if (standalone && command === GUARD_COMMAND) return guardService(args);
  const home = lumenHome();
  switch (command) {
    case 'version':
    case '--version':
      return console.log(VERSION);
    case 'update':
      if (!standalone) throw new LumenError('usage', 400, 'From a checkout, run bun run lumen upgrade.');
      refuseOffline();
      return process.platform === 'win32' ? windowsUpdate(VERSION, args) : binaryUpdate(VERSION, args);
    case 'mcp':
      return mcpCommand(home, args, (action) => withAppData(home, action));
    case 'setup':
      return withAppData(home, upgrading => setup(home, upgrading));
    case 'desktop':
      if (standalone) throw new LumenError('desktop_disabled', 400, 'Use lumen start to open Lumen.');
      return desktopCommand(home, args);
    case 'upgrade':
      if (standalone) throw new LumenError('usage', 400, 'Run lumen update.');
      refuseOffline();
      return runUpgrade(home, args);
    case 'logs':
      return logsCommand(home, args);
    case 'speech-worker':
      return (await import('./voice/speech-worker')).speechWorker(args);
    case 'start':
      return start(home, args);
    case 'collections':
      return withAppData(home, () => listCollections(home));
    case 'keys': {
      const secrets = await withAppData(home, () => {
        const { secrets, close } = openFirst(home);
        close();
        return secrets;
      });
      const [action, name] = args;
      const write = action === 'store' || action === 'set' || action === 'delete' || action === 'clear-pending';
      const auditKey = async (outcome: string) => {
        if (!write) return;
        await withAppData(home, () => {
          const app = openApp(home);
          try {
            app.audit.append({ actor: 'user', action: `cli.keys.${action}`, outcome,
              entity: secrets.definitions.find((item) => item.name === name)?.name });
          } finally {
            app.close();
          }
        });
      };
      try {
        await keysCommand(secrets, args);
      } catch (error) {
        await auditKey(error instanceof LumenError ? error.code : 'error');
        throw error;
      }
      await auditKey('accepted');
      return;
    }
    case 'export':
      return withAppData(home, () => exportCommand(home, args));
    case 'help':
    case '--help':
    case '-h':
      return console.log(HELP);
    default:
      // The unknown text is not repeated: it could be a pasted secret.
      throw new LumenError('unknown_command', 400, `Run: ${invocation} help`);
  }
}

main().catch((error) => {
  const message =
    error instanceof LumenError
      ? (missingWords(error) ?? error.detail ?? error.code)
      : error instanceof Error
        ? `${error.name}: ${error.message}`
        : 'Unknown error';
  console.error(redactStoredText(message));
  process.exit(missingExit(error));
});
