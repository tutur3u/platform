import type { SqlExec } from './sql-store';
import { defaultMeta } from './store';
import type { AppQueueState, MainFollowMeta } from './main-follow-types';

export function defaultMainFollowMeta(now = 0): MainFollowMeta {
  return {
    ...defaultMeta(now),
    lastEnqueuedSha: null,
    lastGreenShaAt: null,
    noGreenShaSince: null,
    pendingWake: false,
    consecutiveAuthFailures: 0,
    alerted50Day: null,
    alerted80Day: null,
    alertedGh50Day: null,
    alertedGh80Day: null,
  };
}

export interface MainFollowStore {
  readMeta(): MainFollowMeta;
  writeMeta(meta: MainFollowMeta): void;
  readApp(app: string): AppQueueState | null;
  writeApp(state: AppQueueState): void;
  listApps(): AppQueueState[];
  countRequest(day: string, limit: number): number | null;
  budgetUsed(day: string): number;
  countGithubWrites(day: string, delta: number, limit: number): number | null;
  githubWritesUsed(day: string): number;
}

// WITHOUT ROWID tables with no secondary indexes keep every app and budget
// update to 1 billed SQLite row write.
const SCHEMA = [
  'CREATE TABLE IF NOT EXISTS mf_meta (id INTEGER PRIMARY KEY CHECK (id = 1), data TEXT NOT NULL)',
  'CREATE TABLE IF NOT EXISTS mf_apps (app TEXT PRIMARY KEY, data TEXT NOT NULL) WITHOUT ROWID',
  'CREATE TABLE IF NOT EXISTS mf_budget (day TEXT PRIMARY KEY, used INTEGER NOT NULL) WITHOUT ROWID',
];

const ghKey = (day: string) => `gh:${day}`;

export class SqlMainFollowStore implements MainFollowStore {
  constructor(private readonly sql: SqlExec) {
    for (const statement of SCHEMA) sql.exec(statement);
  }

  #rows<T>(query: string, ...bindings: unknown[]) {
    return this.sql
      .exec<{ data: string }>(query, ...bindings)
      .toArray()
      .map((row) => JSON.parse(row.data) as T);
  }

  readMeta(): MainFollowMeta {
    const raw = this.#rows<Partial<MainFollowMeta>>(
      'SELECT data FROM mf_meta WHERE id = 1'
    )[0];
    if (!raw) return defaultMainFollowMeta(0);
    return { ...defaultMainFollowMeta(0), ...raw };
  }

  writeMeta(meta: MainFollowMeta) {
    this.sql.exec(
      'INSERT INTO mf_meta (id, data) VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET data = excluded.data',
      JSON.stringify(meta)
    );
  }

  readApp(app: string): AppQueueState | null {
    return (
      this.#rows<AppQueueState>(
        'SELECT data FROM mf_apps WHERE app = ?',
        app
      )[0] ?? null
    );
  }

  writeApp(state: AppQueueState) {
    this.sql.exec(
      'INSERT INTO mf_apps (app, data) VALUES (?, ?) ON CONFLICT(app) DO UPDATE SET data = excluded.data',
      state.app,
      JSON.stringify(state)
    );
  }

  listApps(): AppQueueState[] {
    return this.#rows<AppQueueState>(
      'SELECT data FROM mf_apps ORDER BY app ASC'
    );
  }

  countRequest(day: string, limit: number): number | null {
    const used = this.budgetUsed(day);
    if (used >= limit) return null;
    this.sql.exec(
      'DELETE FROM mf_budget WHERE day != ? AND day != ?',
      day,
      ghKey(day)
    );
    this.sql.exec(
      'INSERT INTO mf_budget (day, used) VALUES (?, 1) ON CONFLICT(day) DO UPDATE SET used = used + 1',
      day
    );
    return used + 1;
  }

  budgetUsed(day: string): number {
    return (
      this.sql
        .exec<{ used: number }>('SELECT used FROM mf_budget WHERE day = ?', day)
        .toArray()[0]?.used ?? 0
    );
  }

  countGithubWrites(day: string, delta: number, limit: number): number | null {
    if (delta <= 0) return this.githubWritesUsed(day);
    const used = this.githubWritesUsed(day);
    if (used + delta > limit) return null;
    const key = ghKey(day);
    this.sql.exec(
      'DELETE FROM mf_budget WHERE day != ? AND day != ?',
      day,
      key
    );
    this.sql.exec(
      'INSERT INTO mf_budget (day, used) VALUES (?, ?) ON CONFLICT(day) DO UPDATE SET used = used + ?',
      key,
      delta,
      delta
    );
    return used + delta;
  }

  githubWritesUsed(day: string): number {
    return (
      this.sql
        .exec<{ used: number }>(
          'SELECT used FROM mf_budget WHERE day = ?',
          ghKey(day)
        )
        .toArray()[0]?.used ?? 0
    );
  }
}

export class MemoryMainFollowStore implements MainFollowStore {
  meta: MainFollowMeta = defaultMainFollowMeta(0);
  apps = new Map<string, AppQueueState>();
  budget = new Map<string, number>();

  readMeta() {
    return structuredClone(this.meta);
  }

  writeMeta(meta: MainFollowMeta) {
    this.meta = structuredClone(meta);
  }

  readApp(app: string) {
    const state = this.apps.get(app);
    return state ? structuredClone(state) : null;
  }

  writeApp(state: AppQueueState) {
    this.apps.set(state.app, structuredClone(state));
  }

  listApps() {
    return [...this.apps.values()]
      .sort((a, b) => a.app.localeCompare(b.app))
      .map((entry) => structuredClone(entry));
  }

  countRequest(day: string, limit: number) {
    const used = this.budgetUsed(day);
    if (used >= limit) return null;
    for (const k of [...this.budget.keys()]) {
      if (k !== day && k !== ghKey(day)) this.budget.delete(k);
    }
    this.budget.set(day, used + 1);
    return used + 1;
  }

  budgetUsed(day: string) {
    return this.budget.get(day) ?? 0;
  }

  countGithubWrites(day: string, delta: number, limit: number) {
    if (delta <= 0) return this.githubWritesUsed(day);
    const used = this.githubWritesUsed(day);
    if (used + delta > limit) return null;
    const key = ghKey(day);
    for (const k of [...this.budget.keys()]) {
      if (k !== day && k !== key) this.budget.delete(k);
    }
    this.budget.set(key, used + delta);
    return used + delta;
  }

  githubWritesUsed(day: string) {
    return this.budget.get(ghKey(day)) ?? 0;
  }
}
