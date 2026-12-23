import { Database } from 'bun:sqlite';
import { closeSync, existsSync, lstatSync, openSync } from 'node:fs';
import { join } from 'node:path';
import { showDollars } from './prices';
import { benchmarkFolder, privateFolder, Refused } from './private-files';

const SCHEMA = `
  CREATE TABLE budget (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    most INTEGER NOT NULL CHECK (most > 0),
    earlier INTEGER NOT NULL CHECK (earlier >= 0),
    opened TEXT NOT NULL
  ) STRICT;
  CREATE TABLE requests (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    run TEXT NOT NULL,
    model TEXT NOT NULL,
    at TEXT NOT NULL,
    reserved INTEGER NOT NULL CHECK (reserved > 0),
    cost INTEGER CHECK (cost > 0),
    settled TEXT
  ) STRICT;
  CREATE TRIGGER budget_stays BEFORE UPDATE ON budget BEGIN SELECT RAISE(ABORT, 'the budget cannot be changed'); END;
  CREATE TRIGGER budget_kept BEFORE DELETE ON budget BEGIN SELECT RAISE(ABORT, 'the budget cannot be removed'); END;
  CREATE TRIGGER requests_kept BEFORE DELETE ON requests BEGIN SELECT RAISE(ABORT, 'a request cannot be removed'); END;
  CREATE TRIGGER requests_open BEFORE INSERT ON requests WHEN NEW.cost IS NOT NULL OR NEW.settled IS NOT NULL
    BEGIN SELECT RAISE(ABORT, 'a request starts without a cost'); END;
  CREATE TRIGGER requests_settle_once BEFORE UPDATE ON requests
    WHEN OLD.cost IS NOT NULL OR NEW.cost IS NULL OR NEW.settled IS NULL OR NEW.id IS NOT OLD.id OR NEW.run IS NOT OLD.run
      OR NEW.model IS NOT OLD.model OR NEW.at IS NOT OLD.at OR NEW.reserved IS NOT OLD.reserved
    BEGIN SELECT RAISE(ABORT, 'a request can only be settled once'); END;
  PRAGMA user_version = 1;
`;

export interface Spending {
  limit: number;
  /** Everything counted: real costs, and the highest possible cost of each request whose real cost is not known. */
  counted: number;
  /** The part of `counted` that is a highest possible cost. */
  unsettled: number;
  left: number;
  requests: number;
  /** A request cost more than the most it could cost, so the prices on record are wrong. */
  exceeded: boolean;
}

/** The table of requests and every trigger, as SQLite keeps them. The budget's own limit may differ between versions. */
const rules = (db: Database) => JSON.stringify(db.query("SELECT type, name, sql FROM sqlite_schema WHERE type = 'trigger' OR name = 'requests' ORDER BY name").all());
const EXPECTED = (() => {
  const db = new Database(':memory:');
  try {
    db.run(SCHEMA);
    return rules(db);
  } finally {
    db.close();
  }
})();

const HOUR = 3_600_000;

const file = (folder: string) => join(folder, 'spending.sqlite');

/**
 * Every request to a paid service, counted at its highest possible cost before it is sent. That cost stays
 * until the service itself says what the request cost: a request that failed, was cancelled, or whose
 * program stopped is never handed back. One file for all runs and all processes on this computer.
 */
export class Ledger {
  private constructor(private readonly db: Database) {}

  /** Starts the one ledger. `limit` is the most that may ever be spent on tests, in billionths of a dollar, and never changes. `earlier` is what was already spent without it, such as on another computer. */
  static create({ limit, earlier, folder = benchmarkFolder() }: { limit: number; earlier: number; folder?: string }): Ledger {
    if (!Number.isSafeInteger(limit) || limit <= 0) throw new Refused('limit', 'The limit must be above zero.');
    if (!Number.isSafeInteger(earlier) || earlier < 0) throw new Refused('limit', 'Say what was already spent, 0 if nothing.');
    privateFolder(folder);
    try {
      // Fails when it exists, so two people cannot both start one and none is ever replaced.
      closeSync(openSync(file(folder), 'wx', 0o600));
    } catch {
      throw new Refused('ledger', 'The spending ledger already exists. It is never started again.');
    }
    const db = connect(folder);
    db.transaction(() => {
      db.run(SCHEMA);
      db.query('INSERT INTO budget (id, most, earlier, opened) VALUES (1, ?, ?, ?)').run(limit, earlier, new Date().toISOString());
    }).immediate();
    return new Ledger(db);
  }

  /** A ledger that is missing, damaged or readable by others stops every paid request. */
  static open(folder = benchmarkFolder()): Ledger {
    if (!existsSync(file(folder))) throw new Refused('ledger', 'There is no spending ledger, so nothing paid can run. Start one with: budget open');
    privateFolder(folder);
    const found = lstatSync(file(folder));
    if (!found.isFile() || found.uid !== process.getuid?.() || found.mode & 0o077) throw new Refused('ledger', 'The spending ledger must be a file only you can open.');
    let db: Database | undefined;
    try {
      db = connect(folder);
      const ledger = new Ledger(db);
      const { user_version } = db.query('PRAGMA user_version').get() as { user_version: number };
      const { quick_check } = db.query('PRAGMA quick_check(1)').get() as { quick_check: string };
      const { rows, last } = db.query("SELECT (SELECT COUNT(*) FROM requests) AS rows, COALESCE((SELECT seq FROM sqlite_sequence WHERE name = 'requests'), 0) AS last").get() as { rows: number; last: number };
      // SQLite counts every request ever entered, so one that was taken out is missed. The rules must still be the ones above.
      if (user_version !== 1 || quick_check !== 'ok' || rows !== last || rules(db) !== EXPECTED) throw new Error();
      ledger.spending();
      return ledger;
    } catch {
      db?.close();
      throw new Refused('ledger', 'The spending ledger cannot be read, so nothing paid can run.');
    }
  }

  spending(): Spending {
    const budget = this.db.query('SELECT most, earlier FROM budget WHERE id = 1').get() as { most: number; earlier: number } | null;
    const sums = this.db.query(`SELECT COUNT(*) AS requests, COALESCE(SUM(COALESCE(cost, reserved)), 0) AS counted,
      COALESCE(SUM(CASE WHEN cost IS NULL THEN reserved END), 0) AS unsettled, COALESCE(MAX(cost > reserved), 0) AS exceeded FROM requests`)
      .get() as { requests: number; counted: number; unsettled: number; exceeded: number };
    if (!budget) throw new Refused('ledger', 'The spending ledger holds no limit.');
    const limit = budget.most, counted = budget.earlier + sums.counted;
    if (![limit, counted].every(Number.isSafeInteger) || limit <= 0) throw new Refused('ledger', 'The spending ledger cannot be added up.');
    return { limit, counted, unsettled: sums.unsettled, left: Math.max(0, limit - counted), requests: sums.requests, exceeded: Boolean(sums.exceeded) };
  }

  /**
   * Counts the highest possible cost of one request, or refuses it. The check and the entry are one step
   * that no other process can come between, and it is on disk before this returns.
   */
  reserve({ run, model, most }: { run: string; model: string; most: number }): number {
    if (!Number.isSafeInteger(most) || most <= 0) throw new Refused('price', 'The highest cost of this request is not known.');
    return this.db.transaction(() => {
      const { counted, limit, exceeded } = this.spending();
      const { latest } = this.db.query('SELECT MAX(at) AS latest FROM (SELECT at FROM requests UNION ALL SELECT opened FROM budget)').get() as { latest: string };
      // A clock set back could bring back a price that no longer holds.
      if (!(Date.parse(latest) <= Date.now() + HOUR)) throw new Refused('clock', 'The spending ledger holds a later time than this computer’s clock. Set the clock first.');
      if (exceeded) throw new Refused('price', 'A request cost more than the most it could cost. The prices on record are wrong, so nothing paid can run.');
      if (counted + most > limit) {
        throw new Refused('limit', `The limit of ${showDollars(limit)} would be passed: ${showDollars(counted)} is counted and this request could cost ${showDollars(most)}.`);
      }
      const { lastInsertRowid } = this.db.query('INSERT INTO requests (run, model, at, reserved) VALUES (?, ?, ?, ?)').run(run, model, new Date().toISOString(), most);
      return Number(lastInsertRowid);
    }).immediate();
  }

  /** Replaces the highest possible cost with the real one, once. */
  settle(request: number, cost: number) {
    if (!Number.isSafeInteger(cost) || cost <= 0) throw new Refused('cost', 'The cost of this request is not known.');
    const { reserved } = this.db.query('SELECT reserved FROM requests WHERE id = ?').get(request) as { reserved: number };
    this.db.query('UPDATE requests SET cost = ?, settled = ? WHERE id = ?').run(cost, new Date().toISOString(), request);
    if (cost > reserved) throw new Refused('price', 'The request cost more than the most it could cost. Nothing paid can run until the prices are checked.');
  }

  close() {
    this.db.close();
  }
}

function connect(folder: string) {
  const db = new Database(file(folder), { readwrite: true, create: false, strict: true });
  try {
    db.run('PRAGMA busy_timeout = 30000');
    // An entry must survive a crash or a power cut before the request leaves.
    db.run('PRAGMA journal_mode = DELETE');
    db.run('PRAGMA synchronous = EXTRA');
    db.run('PRAGMA fullfsync = ON');
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}
