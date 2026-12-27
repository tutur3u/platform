import { Database } from 'bun:sqlite';
import { constants, closeSync, existsSync, fchmodSync, fstatSync, openSync } from 'node:fs';
import { LumenError } from '../errors';
import { redactStoredText } from '../secrets/redact';

export const LOG_LEVELS = ['debug', 'info', 'warn', 'error'] as const;
export const LOG_SOURCES = ['ai', 'generation', 'import', 'migration', 'upgrade', 'server', 'sync', 'app'] as const;
export const DEFAULT_LOG_LIMIT = 200;
export const MAX_LOG_LIMIT = 500;
export const DEFAULT_RETENTION_DAYS = 14;
export const LOG_CAP = 50_000;
const HOUR = 60 * 60 * 1000;
const TRIM_CAP = 'DELETE FROM entries WHERE id <= (SELECT id FROM entries ORDER BY id DESC LIMIT 1 OFFSET ?)';

export type LogLevel = (typeof LOG_LEVELS)[number];
export type LogSource = (typeof LOG_SOURCES)[number];
type LogData = Record<string, unknown>;

export interface LogEntry {
  id: number;
  ts: number;
  level: LogLevel;
  source: LogSource;
  event: string;
  message: string;
  data: LogData | null;
}

export interface LogQuery {
  level?: LogLevel;
  source?: LogSource;
  q?: string;
  after?: number;
  limit?: number;
}

interface LoggerOptions {
  retentionDays?: () => number;
  verbose?: () => boolean;
  now?: () => number;
  readonly?: boolean;
  /** Lumen's retention review controls deletions when this is enabled. */
  manualRetention?: boolean;
}

type LogRow = Omit<LogEntry, 'data'> & { data: string | null };

export function retentionDays(value: number) {
  return Number.isInteger(value) && value >= 1 && value <= 365 ? value : DEFAULT_RETENTION_DAYS;
}

function clean(text: string) {
  return redactStoredText(text).slice(0, 2000);
}

function cleanData(value: unknown): unknown {
  if (typeof value === 'string') return clean(value);
  if (Array.isArray(value)) return value.map(cleanData);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [clean(key), cleanData(item)]));
  }
  return value;
}

function toEntry(row: LogRow): LogEntry {
  return {
    ...row,
    event: clean(row.event),
    message: clean(row.message),
    data: row.data === null ? null : cleanData(JSON.parse(row.data)) as LogData,
  };
}

/** IDs stay monotonic through pruning and clearing so an open tail can keep its cursor. */
export class Logger {
  private db?: Database;
  private timer?: ReturnType<typeof setInterval>;

  constructor(readonly path: string, private readonly options: LoggerOptions = {}) {
    if (options.readonly) return;
    this.bestEffort(() => {
      if (path !== ':memory:') {
        const fd = openSync(path, constants.O_CREAT | constants.O_RDWR | constants.O_NOFOLLOW | constants.O_NONBLOCK, 0o600);
        try {
          if (!fstatSync(fd).isFile()) throw new Error('Expected a regular log file');
          if (process.platform !== 'win32') fchmodSync(fd, 0o600);
        } finally {
          closeSync(fd);
        }
      }
      const db = new Database(path);
      try {
        db.run('PRAGMA busy_timeout = 250');
        db.run('PRAGMA journal_mode = WAL');
        db.run('PRAGMA secure_delete = ON');
        db.exec(`
          CREATE TABLE IF NOT EXISTS entries (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            ts INTEGER NOT NULL,
            level TEXT NOT NULL,
            source TEXT NOT NULL,
            event TEXT NOT NULL,
            message TEXT NOT NULL,
            data TEXT
          );
          CREATE INDEX IF NOT EXISTS entries_by_ts ON entries(ts);
        `);
      } catch (error) {
        db.close();
        throw error;
      }
      this.db = db;
      if (!options.manualRetention) {
        this.prune();
        this.timer = schedulePrune(this);
      }
    });
  }

  log(level: LogLevel, source: LogSource, event: string, message: string, data?: LogData) {
    this.bestEffort(() => {
      const db = this.database();
      db.transaction(() => {
        const row = db.query(
          'INSERT INTO entries (ts, level, source, event, message, data) VALUES (?, ?, ?, ?, ?, ?) RETURNING id'
        ).get(this.now(), clean(level), clean(source), clean(event), clean(message), data ? JSON.stringify(cleanData(data)) : null) as { id: number };
        // The rowid predicate bounds the log even during a burst between hourly prunes.
        if (!this.options.manualRetention && row.id > LOG_CAP && db.query('SELECT 1 FROM entries WHERE id <= ? LIMIT 1').get(row.id - LOG_CAP)) {
          db.query(TRIM_CAP).run(LOG_CAP);
        }
      })();
    });
  }

  /** Sensitive text must be passed separately from metadata. */
  content(prompt: () => string): { prompt?: string } {
    try {
      return this.options.verbose?.() ? { prompt: prompt() } : {};
    } catch {
      return {};
    }
  }

  list(query: LogQuery = {}, order: 'newest' | 'oldest' = 'newest') {
    const limit = Math.min(MAX_LOG_LIMIT, Math.max(1, query.limit ?? DEFAULT_LOG_LIMIT));
    const after = query.after ?? 0;
    const conditions = ['id > ?'];
    const parameters: (string | number)[] = [after];
    if (query.level) {
      const levels = LOG_LEVELS.slice(LOG_LEVELS.indexOf(query.level));
      conditions.push(`level IN (${levels.map(() => '?').join(', ')})`);
      parameters.push(...levels);
    }
    if (query.source) {
      conditions.push('source = ?');
      parameters.push(query.source);
    }
    if (query.q?.trim()) {
      const search = `%${query.q.trim().replace(/[\\%_]/g, '\\$&')}%`;
      conditions.push("(message LIKE ? ESCAPE '\\' OR event LIKE ? ESCAPE '\\')");
      parameters.push(search, search);
    }
    const read = (db: Database) =>
      (db.query(`
        SELECT * FROM entries WHERE ${conditions.join(' AND ')}
        ORDER BY id ${order === 'newest' ? 'DESC' : 'ASC'} LIMIT ?
      `).all(...parameters, limit) as LogRow[]).map(toEntry);
    const entries = this.options.readonly ? this.readFile(read) : read(this.database());
    return { entries, lastId: Math.max(after, ...entries.map((entry) => entry.id)) };
  }

  *entries(): IterableIterator<LogEntry> {
    const rows = this.options.manualRetention
      ? this.database().query('SELECT * FROM entries ORDER BY id DESC').iterate()
      : this.database().query('SELECT * FROM entries ORDER BY id DESC LIMIT ?').iterate(LOG_CAP);
    for (const row of rows) yield toEntry(row as LogRow);
  }

  clear() {
    this.database().run('DELETE FROM entries');
    this.bestEffort(() => this.database().run('PRAGMA wal_checkpoint(TRUNCATE)'));
  }

  retention(cutoff: number) {
    return this.database().query(`
      SELECT count(*) AS count, max(id) AS last, coalesce(sum(length(CAST(message AS BLOB)) + coalesce(length(CAST(data AS BLOB)), 0)), 0) AS bytes
      FROM entries WHERE ts < ?
    `).get(cutoff) as { count: number; last: number | null; bytes: number };
  }

  deleteBefore(cutoff: number) {
    return this.database().query('DELETE FROM entries WHERE ts < ?').run(cutoff).changes;
  }

  analytics(after: number, before: number) {
    const db = this.database();
    const rows = db.query(`
      SELECT event, level, json_extract(data, '$.latencyMs') AS latency,
        CASE WHEN event = 'cache_hit' THEN coalesce(json_extract(data, '$.count'), 1) ELSE 0 END AS cache_hits
      FROM entries WHERE ts >= ? AND ts <= ? ORDER BY id DESC LIMIT 50000
    `).all(after, before) as { event: string; level: string; latency: number | null; cache_hits: number }[];
    const times = rows.flatMap(({ latency }) => typeof latency === 'number' ? [latency] : []).sort((a, b) => a - b);
    const percentile = (p: number) => times[Math.max(0, Math.ceil(times.length * p) - 1)] ?? null;
    return {
      p50: percentile(0.5), p95: percentile(0.95),
      errors: rows.filter((row) => row.level === 'error').length,
      warnings: rows.filter((row) => row.level === 'warn').length,
      retries: rows.filter((row) => row.event === 'retry').length,
      cacheHits: rows.reduce((sum, row) => sum + row.cache_hits, 0),
      sampled: rows.length,
    };
  }

  prune() {
    if (this.options.manualRetention) return;
    this.bestEffort(() => {
      const db = this.database();
      db.transaction(() => {
        const days = retentionDays(this.options.retentionDays?.() ?? DEFAULT_RETENTION_DAYS);
        db.query('DELETE FROM entries WHERE ts < ?').run(this.now() - days * 24 * HOUR);
        db.query(TRIM_CAP).run(LOG_CAP);
      })();
    });
  }

  close() {
    clearInterval(this.timer);
    this.bestEffort(() => this.db?.close());
    this.db = undefined;
  }

  private now() {
    return (this.options.now ?? Date.now)();
  }

  private database() {
    if (!this.db) throw new LumenError('logs_unavailable', 503);
    return this.db;
  }

  private readFile(read: (db: Database) => LogEntry[]): LogEntry[] {
    if (!existsSync(this.path)) return [];
    let db: Database | undefined;
    try {
      db = new Database(this.path, { readonly: true });
      db.run('PRAGMA busy_timeout = 250');
      // The CLI can start following before the logging database has been opened.
      return db.query("SELECT 1 FROM sqlite_master WHERE name = 'entries' AND type = 'table'").get() ? read(db) : [];
    } catch {
      if (!db && !existsSync(this.path)) return [];
      throw new LumenError('logs_unavailable', 503);
    } finally {
      db?.close();
    }
  }

  private bestEffort(action: () => void) {
    try {
      action();
    } catch {
      // Log storage is optional for the operation that produced the event.
    }
  }
}

function schedulePrune(logger: Logger) {
  const reference = new WeakRef(logger);
  const timer = setInterval(() => {
    const current = reference.deref();
    if (current) current.prune();
    else clearInterval(timer);
  }, HOUR);
  return timer.unref();
}
