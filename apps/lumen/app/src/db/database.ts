import { FACTS_MIGRATION } from '../facts/migration';
import { MIND_MIGRATION } from '../mind/migration';
import { STUDIO_MIGRATION, STUDIO_ORIGIN_MIGRATION } from '../studio/migration';
import { WORKSPACE_MIGRATION } from '../workspaces/migration';
import { DIRECT_HISTORY_MIGRATION } from '../data/direct-history-migration';
import { LEARNING_MIGRATION, CONSENT_MIGRATION } from '../learning/migration';
import { PLAN_MIGRATION } from '../plans/migration';
import { Database } from 'bun:sqlite';
import { chmodSync, rmSync } from 'node:fs';
import { AUDIT_MIGRATION } from '../audit/migration';
import { hasTwin } from './upgrade-backup';
import { RAW_MIGRATION } from '../data/raw-migration';
import { HISTORY_MIGRATION } from '../data/history-migration';
import { CHAT_MIGRATION } from '../chat/migration';
import { USAGE_ANALYTICS_MIGRATION } from '../usage/migration';
import { LumenError } from '../errors';

/** Append only. The index + 1 is the schema version stored in the file. */
export const MIGRATIONS = [
  `
  CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  CREATE TABLE collections (
    id TEXT PRIMARY KEY,
    kind TEXT NOT NULL,
    name TEXT NOT NULL,
    fields TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    updated_by TEXT NOT NULL,
    deleted INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE records (
    id TEXT PRIMARY KEY,
    collection_id TEXT NOT NULL REFERENCES collections(id),
    data TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    updated_by TEXT NOT NULL,
    deleted INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX records_by_collection ON records (collection_id, deleted, created_at);
  CREATE TABLE generations (
    id TEXT PRIMARY KEY,
    collection_id TEXT NOT NULL,
    provider TEXT NOT NULL,
    model TEXT NOT NULL,
    prompt TEXT NOT NULL,
    requested INTEGER NOT NULL,
    created INTEGER NOT NULL,
    error TEXT,
    created_at INTEGER NOT NULL
  );
  `,
  // 2: links between records, from relation fields and [[wikilinks]] in text, and
  // stored embeddings. Both are indexes rebuilt from record data, so adding them
  // changes no existing row; the store fills the link index once on first open.
  `
  CREATE TABLE links (
    source_id TEXT NOT NULL REFERENCES records(id),
    field TEXT NOT NULL,
    label TEXT NOT NULL,
    target_id TEXT REFERENCES records(id),
    created_at INTEGER NOT NULL,
    PRIMARY KEY (source_id, field, label)
  );
  CREATE INDEX links_by_target ON links (target_id);
  CREATE TABLE embeddings (
    record_id TEXT NOT NULL REFERENCES records(id),
    model TEXT NOT NULL,
    hash TEXT NOT NULL,
    vector BLOB NOT NULL,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (record_id, model)
  );
  `,
  // Revisions allow stale vectors to be skipped by queries and found by bounded indexing.
  `
  ALTER TABLE embeddings ADD COLUMN record_version INTEGER;
  ALTER TABLE embeddings ADD COLUMN collection_version INTEGER;
  ALTER TABLE embeddings ADD COLUMN endpoint TEXT;
  `,
  // Version 4 fences the implicit Off setting on upgraded databases.
  'SELECT 1;',
  `
  CREATE TABLE ai_usage (
    id INTEGER PRIMARY KEY,
    ts INTEGER NOT NULL,
    operation TEXT NOT NULL,
    provider TEXT NOT NULL,
    model TEXT NOT NULL,
    input_tokens INTEGER,
    output_tokens INTEGER,
    total_tokens INTEGER,
    cost_nanos INTEGER,
    thread_id TEXT
  );
  CREATE INDEX ai_usage_by_time ON ai_usage (ts);
  CREATE INDEX ai_usage_by_thread ON ai_usage (thread_id) WHERE thread_id IS NOT NULL;
  `,
  CHAT_MIGRATION,
  HISTORY_MIGRATION,
  RAW_MIGRATION,
  AUDIT_MIGRATION,
  `
  ALTER TABLE ai_usage ADD COLUMN dataset_id TEXT;
  ALTER TABLE ai_usage ADD COLUMN lens_id TEXT;
  CREATE TABLE dataset_snapshots (
    id TEXT PRIMARY KEY, collection_id TEXT NOT NULL, ts INTEGER NOT NULL, body TEXT NOT NULL
  );
  `,
  USAGE_ANALYTICS_MIGRATION,
  // A chosen icon per collection. Null keeps the icon of the collection's kind.
  'ALTER TABLE collections ADD COLUMN icon TEXT;',
  'ALTER TABLE chat_turns ADD COLUMN activity TEXT;',
  LEARNING_MIGRATION,
  PLAN_MIGRATION,
  'ALTER TABLE records ADD COLUMN synthetic INTEGER NOT NULL DEFAULT 0 CHECK (synthetic IN (0, 1));',
  CONSENT_MIGRATION,
  DIRECT_HISTORY_MIGRATION,
  WORKSPACE_MIGRATION,
  STUDIO_MIGRATION,
  STUDIO_ORIGIN_MIGRATION,
  MIND_MIGRATION,
  FACTS_MIGRATION,
];

/** How long a start waits for another process that uses the same file. */
const WAIT_MS = 5_000;

/**
 * A file that was just restored is not in write-ahead mode yet. SQLite does not wait while it switches one, so of several
 * starts at once some would stop. Once one of them has switched it, there is nothing left to do for the others.
 */
function writeAhead(db: Database) {
  for (const until = Date.now() + WAIT_MS; ;) {
    try { db.run('PRAGMA journal_mode = WAL'); return; } catch (error) {
      if (!String((error as { code?: unknown }).code).startsWith('SQLITE_BUSY') || Date.now() >= until) { db.close(); throw error; }
      Bun.sleepSync(20);
    }
  }
}

export function openDatabase(path: string, onMigration?: (from: number, to: number) => void, beforeMigration?: () => string | null | void, existingOnly = false, reservation?: { verify(): void; close(): void }) {
  let db: Database;
  try {
    db = new Database(path, existingOnly ? { readwrite: true, create: false, strict: true } : { create: true, strict: true });
    try {
      if (reservation) reservation.verify();
      else if (path !== ':memory:' && process.platform !== 'win32') chmodSync(path, 0o600);
    } catch (error) { db.close(); throw error; }
  } finally { reservation?.close(); }
  // First of all, so opening waits too while another process starts or closes with this file.
  db.run(`PRAGMA busy_timeout = ${WAIT_MS}`);
  writeAhead(db);
  // Every save goes to the drive before it counts as saved. Left alone, the SQLite of macOS does that only when it takes the
  // log into the file, and the last saves are gone when the system stops. The second one keeps the order in which the drive
  // writes them there, so a power cut never leaves a later save without an earlier one. The drive may still hold the last
  // ones in its own memory: this SQLite never asks it to empty that. Other systems do not know the second one.
  db.run('PRAGMA synchronous = FULL');
  db.run('PRAGMA fullfsync = ON');
  db.run('PRAGMA foreign_keys = ON');
  // Deleted content is overwritten rather than left in free pages.
  db.run('PRAGMA secure_delete = ON');
  let from: number;
  try {
    from = migrate(db, beforeMigration);
  } catch (error) {
    db.close();
    throw error;
  }
  if (from < MIGRATIONS.length && onMigration) {
    try {
      onMigration(from, MIGRATIONS.length);
    } catch {
      // Reporting must not affect a completed migration.
    }
  }
  return db;
}

function migrate(db: Database, beforeMigration?: () => string | null | void) {
  const saved = () => {
    const { user_version: version } = db.query('PRAGMA user_version').get() as { user_version: number };
    if (version > MIGRATIONS.length) throw new LumenError('database_too_new', 500, 'Update Lumen to open this database');
    return version;
  };
  const current = saved();
  const backup = current > 0 && current < MIGRATIONS.length ? beforeMigration?.() : undefined;
  try {
    steps();
  } catch (error) {
    // Nothing has changed, so the copy just made holds only what is still here. Kept, there would be one more with every try.
    // A damaged database or disk is different: the copy may be the only whole one, so it stays unless another one is the same.
    try {
      const damaged = /^SQLITE_(?:CORRUPT|NOTADB|IOERR)/.test(String((error as { code?: unknown }).code));
      if (backup && unchanged() && (!damaged || hasTwin(backup))) rmSync(backup, { force: true });
    } catch {
      // One copy too many is no reason to hide why the upgrade failed.
    }
    throw error;
  }
  return current;

  function unchanged() {
    try {
      return saved() === current;
    } catch {
      return false;
    }
  }
  function steps() {
    for (let version = current; version < MIGRATIONS.length;) {
      version = db.transaction(() => {
        // Another Lumen that started at the same moment may have done this step while this one waited.
        const done = saved();
        if (done !== version) return done;
        const sql = MIGRATIONS[version]!;
        // Some preview databases already contain both consent columns.
        const applied = sql === CONSENT_MIGRATION && db.query(
          "SELECT COUNT(*) FROM pragma_table_info('chat_turns') WHERE name IN ('learning_mode','receipt_for') HAVING COUNT(*) = 2"
        ).get();
        if (!applied) db.exec(sql);
        if (version === 3 && current !== 0) {
          db.run("INSERT OR IGNORE INTO meta (key, value) VALUES ('setting.embeddings.provider', 'off')");
        }
        db.run(`PRAGMA user_version = ${version + 1}`);
        return version + 1;
      }).immediate();
    }
  }
}
