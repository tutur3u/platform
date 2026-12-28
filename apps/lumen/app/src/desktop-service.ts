// First, before any service or provider can capture a network implementation.
import { isOffline } from './net/offline';
import type { Database } from 'bun:sqlite';
import { readSync, lstatSync, readdirSync, realpathSync } from 'node:fs';
import { checkData, checkedFile, LostData } from './db/preflight';
import { basename, isAbsolute, resolve } from 'node:path';
import { openApp } from './app';
import { missingExit, refuseMissing } from './db/missing';
import { contract, requireContract } from './service-contract';
import {
  checkout, findInstance, instanceRuntime, processStartedAt, removeInstance, withInstanceLock, writeInstance,
} from './cli-instance';
import { RAW_MAX_BYTES } from './data/raw-types';
import { readDocument, watchDocument } from './data/document-child';
import { READ_COMMAND } from './data/text-extract';
import { MIGRATIONS, openDatabase } from './db/database';
import { LumenError } from './errors';
import { desktopPicker } from './models/desktop-picker';
import { SharedSettings } from './shared/settings';
import type { ProjectFiles } from './workspaces/catalog';
import { disposable, waitForProfile } from './desktop/verified';
import { verifiedGuardian } from './desktop/verified-guardian';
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
  const recoveries: { projectId: string | null; copyId: string }[] = [];
  let recovered = false;
  const app = openApp(home, {
    onRecovery(projectId, copyId) {
      recovered = true;
      // Never expose arbitrary folder names from a restored catalog.
      if (projectId !== null && !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(projectId)) return;
      if (!recoveries.some(item => item.projectId === projectId && item.copyId === copyId)) {
        recoveries.push({ projectId, copyId });
      }
    },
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
        ...(recovered ? { recovery: 'copy_kept', recoveries: recoveries.slice() } : {}),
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

async function readPipe(bytes: Buffer, offset: number, length: number) {
  for (;;) {
    try { return readSync(0, bytes, offset, length, null); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EAGAIN') throw error;
      await Bun.sleep(5);
    }
  }
}

export async function serviceMain() {
  process.umask(0o077);
  if (!standalone) throw new Error('Wrong target');
  requireContract(contract, MIGRATIONS.length);
  const [command, ...args] = process.argv.slice(2);
  if (command === 'verified-worker') {
    if (args.length || process.platform !== 'darwin') throw new Error('Unsupported worker');
    disposable();
    // stdin can be a blocking pipe. The reader cannot enforce its own deadline.
    const deadline = await watchDocument(20000, 1024 * 1024 * 1024, process.ppid);
    const header = Buffer.alloc(1024);
    let end = 0;
    while (end < header.length) {
      if (await readPipe(header, end, 1) !== 1) throw new Error('Missing approval');
      if (header[end] === 10) break;
      end++;
    }
    if (end === header.length) throw new Error('Invalid request');
    const line = header.toString('utf8', 0, end);
    if (line === 'unlock') {
      if (await readPipe(header, 0, 1)) throw new Error('Invalid request');
      deadline.terminate();
      return process.exit(unlockKeychain() ? 0 : 1);
    }
    const fields = JSON.parse(line);
    if (!Array.isArray(fields) || fields.length !== 5 || fields[3] !== String(process.ppid) ||
        typeof fields[0] !== 'string' || !fields.slice(1, 4).every(v => typeof v === 'string' && /^[1-9]\d{0,9}$/.test(v)) ||
        !Number.isSafeInteger(fields[4]) || fields[4] < 0 || fields[4] > RAW_MAX_BYTES) throw new Error('Invalid request');
    deadline.terminate();
    // readDocument starts its independent parent, time and RSS watch first.
    return readDocument(fields.slice(0, 4), async () => {
      const body = Buffer.alloc(fields[4]);
      let offset = 0;
      while (offset < body.length) {
        const size = await readPipe(body, offset, Math.min(65536, body.length - offset));
        if (!size) throw new Error('Incomplete document');
        offset += size;
      }
      if (await readPipe(header, 0, 1)) throw new Error('Excess document');
      return body;
    });
  }
  if (command === READ_COMMAND) return readDocument(args);
  if (command === 'speech-worker') return (await import('./voice/speech-worker')).speechWorker(args);
  if (command === UNLOCK_COMMAND) return process.exit(unlockKeychain() ? 0 : 1);
  if (command === 'desktop-verified' || command === 'verified-service') {
    if (args.length || process.platform !== 'darwin') throw new Error('Unsupported launch');
    if (command === 'desktop-verified') return verifiedGuardian();
    const port = await waitForProfile();
    const home = serviceHome();
    keychainMode();
    return withInstanceLock(home, async () => serve(home, port), true);
  }
  const home = serviceHome();
  if (command === GUARD_COMMAND) return guardService(args);
  if (command !== 'start' || args.length !== 3 || args[0] !== '--port' || args[2] !== '--no-open' ||
      !/^\d{1,5}$/.test(args[1] ?? '') || Number(args[1]) > 65535) throw new Error('Unsupported start');
  keychainMode();
  await withInstanceLock(home, async () => serve(home, Number(args[1])), true);
}

// No command, name, directory, token, user text or model metadata in output.
export function serviceFailure(error: unknown): never {
  const code = missingExit(error);
  if (code === 75 || code === 76) {
    console.error(code === 75 ? 'No prior records. Keep lumen.db and lumen.db-wal.' : 'Cannot keep recovery copy. Check space and permissions.');
    process.exit(code);
  }
  const lost = missingExit(error) === 74 || error instanceof LostData || /^SQLITE_(CORRUPT|NOTADB)/.test(String((error as NodeJS.ErrnoException)?.code));
  console.error(lost ? 'Service data missing or damaged' : 'Service unavailable');
  process.exit(lost ? 74 : 1);
}
