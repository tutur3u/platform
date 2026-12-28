// First, before any service or provider can capture a network implementation.
import { isOffline } from './net/offline';
import type { Database } from 'bun:sqlite';
import { lstatSync, readdirSync, realpathSync } from 'node:fs';
import { checkData, checkedFile, LostData } from './db/preflight';
import { basename, isAbsolute, resolve } from 'node:path';
import { openApp } from './app';
import { missingExit, refuseMissing } from './db/missing';
import { contract, requireContract } from './service-contract';
import {
  checkout, findInstance, instanceRuntime, processStartedAt, removeInstance, withInstanceLock, writeInstance,
} from './cli-instance';
import { readDocument } from './data/document-child';
import { READ_COMMAND } from './data/text-extract';
import { MIGRATIONS, openDatabase } from './db/database';
import { LumenError } from './errors';
import { desktopPicker } from './models/desktop-picker';
import { SharedSettings } from './shared/settings';
import type { ProjectFiles } from './workspaces/catalog';
import { guardService, GUARD_COMMAND } from './desktop/guardian';
import { databasePath } from './paths';
import { SAMPLE_ASSETS } from './samples/types';
import manifest from './samples/packs/manifest.json';
import { UNLOCK_COMMAND, unlockKeychain, useQuietKeychain } from './secrets/mac-keychain';
import { keychainMode } from './secrets/store';
import { startServer } from './server/server';
import { newSessionToken, saveSessionToken } from './server/token';
import { standalone } from './standalone';

function serviceHome() {
  const value = process.env.LUMEN_HOME;
  if (!value || !isAbsolute(value)) throw new Error('Missing service folder');
  const home = resolve(value);
  if (basename(home) !== 'data' || !lstatSync(home).isDirectory() || realpathSync(home) !== home) throw new Error('Invalid service folder');
  return home;
}

export function projectFiles(): ProjectFiles {
  return {
    initialize(root, id, folder) {
      if (readdirSync(folder).length) throw new LostData();
      const path = databasePath(folder);
      const verify = checkedFile(path, true, false).reserve();
      const db = openDatabase(path, undefined, undefined, true, verify);
      try { new SharedSettings(db, root, undefined, id).close(); }
      finally { db.close(); }
    },
    read<T>(path: string, active: boolean, see: (db: Database) => T): T {
      try {
        const result = checkData(path, false, active, db => ({ value: see(db) }));
        if (result) return result.value;
      } catch { /* No paths, keys or SQLite details in the response. */ }
      throw new LumenError('project_database_unavailable', 409,
        'This project could not be opened safely. Close the app and try again. Keep the original folder and all its files. Do not replace them.');
    },
  };
}

function serve(home: string, port: number) {
  // Keep a stale note through every failed attempt. writeInstance replaces
  // it atomically only once a checked database and the server are ready.
  if (findInstance(home, checkout, { ...instanceRuntime, remove: () => {} })) throw new Error('Already running');
  const startedAt = processStartedAt(process.pid);
  if (!startedAt) throw new Error('Unknown process');
  refuseMissing(home);
  const checkedRoot = checkedFile(databasePath(home), true, true);
  const existing = checkedRoot.version;
  useQuietKeychain();
  const background = false;
  const app = openApp(home, {
    checkedRoot, projectFiles: projectFiles(),
    desktopPicker,
    autopilot: background,
    pauseBackground: !background,
    samples: async () => ({ [SAMPLE_ASSETS + 'manifest.json']: { body: JSON.stringify(manifest) } }),
  });
  let server: ReturnType<typeof startServer> | undefined;
  try {
    const format = MIGRATIONS.length;
    const row = app.db.query('PRAGMA user_version').get() as { user_version: number };
    if (format !== 23 || row.user_version !== format) throw new Error('Wrong format');
    // Publish the first session only once the main file contains the schema.
    if (!existing) {
      const copy = app.db.query('PRAGMA wal_checkpoint(FULL)').get() as { busy: number; log: number; checkpointed: number };
      if (copy.busy !== 0 || copy.log < 0 || copy.checkpointed !== copy.log) throw new Error('Incomplete first checkpoint');
    }
    // Startup has no need to probe providers, list keys or open a project.
    const routes = app.routes.filter(route =>
      route.path !== '/api/meta' && !/^\/api\/(desktop|update|voice|recordings|speech)(\/|$)/.test(route.path) &&
      (route.method === 'GET' || !/^\/api\/(mind|work|embeddings|samples)(\/|$)/.test(route.path)));
    routes.push({
      method: 'GET', path: '/api/meta',
      handle: () => ({
        desktopService: 1, background, format, contract, dataDir: home,
        features: isOffline() ? ['keys', 'offline'] : ['keys'],
      }),
    });
    const token = newSessionToken();
    server = startServer({ port, token, routes, assets: null, logger: app.logger });
    if (!server.port) throw new Error('Missing port');
    saveSessionToken(home, token);
    const instance = { pid: process.pid, port: server.port, open: false, startedAt };
    writeInstance(home, instance);
    let ending = false;
    const stop = () => {
      if (ending) return;
      ending = true;
      server?.stop(true);
      app.close();
      removeInstance(home, instance);
      process.exit(0);
    };
    process.on('SIGTERM', stop);
    process.on('SIGINT', stop);
  } catch (error) {
    server?.stop(true);
    app.close();
    throw error;
  }
}

export async function serviceMain() {
  process.umask(0o077);
  if (!standalone) throw new Error('Wrong target');
  requireContract(contract, MIGRATIONS.length);
  const [command, ...args] = process.argv.slice(2);
  if (command === READ_COMMAND) return readDocument(args);
  if (command === 'speech-worker') return (await import('./voice/speech-worker')).speechWorker(args);
  if (command === UNLOCK_COMMAND) return process.exit(unlockKeychain() ? 0 : 1);
  const home = serviceHome();
  if (command === GUARD_COMMAND) return guardService(args);
  if (command !== 'start' || args.length !== 3 || args[0] !== '--port' || args[2] !== '--no-open' ||
      !/^\d{1,5}$/.test(args[1] ?? '') || Number(args[1]) > 65535) throw new Error('Unsupported start');
  keychainMode();
  await withInstanceLock(home, async () => serve(home, Number(args[1])), true);
}

// No command, name, directory, token, user text or model metadata in output.
export function serviceFailure(error: unknown): never {
  const lost = missingExit(error) === 74 || error instanceof LostData || /^SQLITE_(CORRUPT|NOTADB)/.test(String((error as NodeJS.ErrnoException)?.code));
  console.error(lost ? 'Service data missing or damaged' : 'Service unavailable');
  process.exit(lost ? 74 : 1);
}
