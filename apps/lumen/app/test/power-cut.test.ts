import type { Database } from 'bun:sqlite';
import { expect, test } from 'bun:test';
import { openApp, openProject } from '../src/app';
import { openDatabase } from '../src/db/database';
import { databasePath } from '../src/paths';
import { memoryKeychain, temporaryHome } from './helpers';

const setting = (db: Database, name: string) => Object.values(db.query(`PRAGMA ${name}`).get() as object)[0];
const settings = (db: Database) => ({ log: setting(db, 'journal_mode'), sync: setting(db, 'synchronous'), full: setting(db, 'fullfsync') });
const SAFE = { log: 'wal', sync: 2, full: 1 };

test('every connection that saves records waits for the drive, new and opened again', () => {
  const { home, cleanup } = temporaryHome();
  const options = { keychain: memoryKeychain(), logsPath: ':memory:' };
  try {
    for (let times = 0; times < 2; times += 1) {
      const db = openDatabase(databasePath(home));
      expect(settings(db)).toEqual(SAFE);
      db.close();
    }
    // The app and the command line open the first way, an agent and every other project the second.
    for (const open of [openApp, openProject]) {
      const app = open(home, options);
      expect(settings(app.db)).toEqual(SAFE);
      app.close();
    }
  } finally { cleanup(); }
});
