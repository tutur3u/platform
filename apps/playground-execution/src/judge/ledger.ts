import type { AdmissionStorage } from '../admission';
import { JUDGE_LANGUAGES, type JudgeLanguage } from './job';

const DAY_MS = 24 * 60 * 60 * 1000;
const RECEIPT_MS = 60 * 60 * 1000;
const CHECK_EVERY_MS = DAY_MS;
// Waits after consecutive failed checks; the last one repeats.
const RETRY_CHECK_MS = [60_000, 5 * 60_000, 30 * 60_000, 60 * 60_000];
const EXTRA_CHECK_MS = 5 * 60_000;
/** Teardowns tried on every tick. After them a slot counts as stuck. */
export const QUICK_CLEANUPS = 20;

export interface JudgeCapacity {
  readonly concurrent: number;
  readonly startsPerDay: number;
  readonly warnAt: number;
}

export const JUDGE_CAPACITY: JudgeCapacity = Object.freeze({
  concurrent: 5,
  startsPerDay: 500,
  warnAt: 250,
});

/** Configuration may lower the ceilings, never raise them. */
export function parseJudgeCapacity(env: {
  JUDGE_MAX_CONCURRENT?: string;
  JUDGE_MAX_STARTS_PER_UTC_DAY?: string;
}): JudgeCapacity {
  function limit(value: string | undefined, maximum: number) {
    if (value === undefined) return maximum;
    const count = Number(value);
    if (!/^[1-9][0-9]*$/u.test(value) || count > maximum)
      throw new Error('Invalid judge capacity configuration');
    return count;
  }
  const startsPerDay = limit(
    env.JUDGE_MAX_STARTS_PER_UTC_DAY,
    JUDGE_CAPACITY.startsPerDay
  );
  return {
    concurrent: limit(env.JUDGE_MAX_CONCURRENT, JUDGE_CAPACITY.concurrent),
    startsPerDay,
    warnAt: Math.min(JUDGE_CAPACITY.warnAt, startsPerDay),
  };
}

/** `ready` takes work. Every other state only empties the queue. */
export type JudgeMode =
  | 'ready'
  | 'paused'
  | 'unchecked'
  | 'daily_limit'
  | 'blocked';

type GateRow = {
  enabled: number;
  changed_at: number;
  day: number;
  starts: number;
  faults: number;
  languages: string;
  next_check_at: number;
  checked_at: number;
  open: number;
  last_job_at: number;
};

/** Run ids and times only. Code, inputs, answers and output never enter it. */
export type JudgeRow = {
  run_id: string;
  slot: number | null;
  taken_at: number;
  expires_at: number;
  delivered: number;
  reported: number;
  attempts: number;
};

export class JudgeLedger {
  private readonly storage: AdmissionStorage;
  private readonly capacity: JudgeCapacity;

  constructor(storage: AdmissionStorage, capacity: JudgeCapacity) {
    this.storage = storage;
    this.capacity = capacity;
    storage.query(`
      CREATE TABLE IF NOT EXISTS judge_gate (
        singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
        enabled INTEGER NOT NULL,
        changed_at INTEGER NOT NULL,
        day INTEGER NOT NULL,
        starts INTEGER NOT NULL,
        faults INTEGER NOT NULL,
        languages TEXT NOT NULL,
        next_check_at INTEGER NOT NULL,
        checked_at INTEGER NOT NULL,
        open INTEGER NOT NULL,
        last_job_at INTEGER NOT NULL
      )`);
    storage.query(
      `INSERT OR IGNORE INTO judge_gate VALUES (1, 0, 0, -1, 0, 0, '', 0, 0, 0, 0)`
    );
    storage.query(`
      CREATE TABLE IF NOT EXISTS judge_runs (
        run_id TEXT PRIMARY KEY,
        slot INTEGER UNIQUE,
        taken_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL,
        delivered INTEGER NOT NULL,
        reported INTEGER NOT NULL,
        attempts INTEGER NOT NULL
      )`);
  }

  private gate(): GateRow {
    const [gate] = this.storage.query<GateRow>(
      'SELECT * FROM judge_gate WHERE singleton = 1'
    );
    if (!gate) throw new Error('Judge gate missing');
    return gate;
  }

  private starts(gate: GateRow, now: number) {
    // A clock reversal keeps the newest UTC day's budget charged.
    return Math.floor(now / DAY_MS) > gate.day ? 0 : gate.starts;
  }

  status(now: number) {
    const gate = this.gate();
    const starts = this.starts(gate, now);
    const languages = JUDGE_LANGUAGES.filter((language) =>
      gate.languages.split(',').includes(language)
    );
    const mode: JudgeMode = !gate.enabled
      ? 'paused'
      : !languages.length
        ? 'unchecked'
        : starts >= this.capacity.startsPerDay
          ? 'daily_limit'
          : this.blocked()
            ? 'blocked'
            : 'ready';
    return {
      mode,
      languages,
      starts,
      startsPerDay: this.capacity.startsPerDay,
      warning: starts >= this.capacity.warnAt,
      faults: gate.faults,
      /** Work may still be queued for this runner. */
      open: Boolean(gate.open),
      changedAt: gate.changed_at,
      lastJobAt: gate.last_job_at,
    };
  }

  /** Returns whether this changed anything. Every start begins unchecked. */
  setEnabled(enabled: boolean, now: number) {
    if (Boolean(this.gate().enabled) === enabled) return false;
    this.storage.query(
      `UPDATE judge_gate SET enabled = ?, changed_at = ?, faults = 0,
         languages = '', next_check_at = 0, checked_at = 0
       WHERE singleton = 1`,
      Number(enabled),
      now
    );
    this.storage.query('UPDATE judge_runs SET attempts = 0');
    return true;
  }

  setOpen(open: boolean) {
    this.storage.query(
      'UPDATE judge_gate SET open = ? WHERE singleton = 1',
      Number(open)
    );
  }

  /** Rows that still hold a machine or owe the queue an answer. */
  unfinished(): JudgeRow[] {
    return Array.from(
      this.storage.query<JudgeRow>(
        'SELECT * FROM judge_runs WHERE slot IS NOT NULL OR reported = 0'
      )
    );
  }

  /** True while every slot is held by a machine that would not go away. */
  private blocked() {
    const { concurrent } = this.capacity;
    const stuck = this.unfinished().filter(
      ({ slot, attempts }) =>
        slot !== null && slot < concurrent && attempts >= QUICK_CLEANUPS
    );
    return stuck.length >= concurrent;
  }

  private freeSlot() {
    const used = new Set(this.unfinished().map(({ slot }) => slot));
    for (let slot = 0; slot < this.capacity.concurrent; slot += 1)
      if (!used.has(slot)) return slot;
    return undefined;
  }

  hasFreeSlot() {
    return this.freeSlot() !== undefined;
  }

  /**
   * Records a job this runner now owns. A machine is reserved and its start
   * counted only when `wantsMachine` holds and the budget allows it; both are
   * stored before any machine starts. A known run id is never taken twice.
   */
  take(
    runId: string,
    wantsMachine: boolean,
    expiresAt: number,
    now: number
  ): { slot: number | null; warn: boolean } | undefined {
    return this.storage.transaction(() => {
      this.storage.query(
        `DELETE FROM judge_runs
         WHERE slot IS NULL AND reported = 1 AND expires_at < ?`,
        now - RECEIPT_MS
      );
      const [known] = this.storage.query<{ run_id: string }>(
        'SELECT run_id FROM judge_runs WHERE run_id = ?',
        runId
      );
      if (known) return undefined;
      const machine = wantsMachine ? this.reserve(now) : null;
      this.storage.query(
        'INSERT INTO judge_runs VALUES (?, ?, ?, ?, 0, 0, 0)',
        runId,
        machine?.slot ?? null,
        now,
        expiresAt
      );
      this.storage.query(
        'UPDATE judge_gate SET last_job_at = ? WHERE singleton = 1',
        now
      );
      return { slot: machine?.slot ?? null, warn: machine?.warn ?? false };
    });
  }

  private reserve(now: number) {
    const gate = this.gate();
    const starts = this.starts(gate, now);
    const slot = this.freeSlot();
    if (
      !gate.enabled ||
      starts >= this.capacity.startsPerDay ||
      slot === undefined
    )
      return null;
    this.storage.query(
      'UPDATE judge_gate SET day = ?, starts = ? WHERE singleton = 1',
      Math.max(Math.floor(now / DAY_MS), gate.day),
      starts + 1
    );
    return { slot, warn: starts + 1 === this.capacity.warnAt };
  }

  /** Takes a machine for the readiness check when one is due. */
  takeCheck(expiresAt: number, now: number) {
    return this.storage.transaction(() => {
      const gate = this.gate();
      if (!gate.enabled || gate.next_check_at > now) return undefined;
      const machine = this.reserve(now);
      if (!machine) return undefined;
      const runId = `check:${now}`;
      // A check owes the queue nothing. It is not due again while it runs.
      this.storage.query(
        'INSERT INTO judge_runs VALUES (?, ?, ?, ?, 0, 1, 0)',
        runId,
        machine.slot,
        now,
        expiresAt
      );
      this.storage.query(
        `UPDATE judge_gate SET next_check_at = ?, checked_at = ?
         WHERE singleton = 1`,
        expiresAt,
        expiresAt
      );
      return { runId, ...machine };
    });
  }

  /** Returns true when this check takes the runner out of service. */
  checked(languages: JudgeLanguage[], now: number) {
    if (languages.length < JUDGE_LANGUAGES.length)
      return this.checkFailed(now, languages);
    this.storage.query(
      `UPDATE judge_gate SET languages = ?, faults = 0, next_check_at = ?,
         checked_at = ?
       WHERE singleton = 1 AND enabled = 1`,
      languages.join(','),
      now + CHECK_EVERY_MS,
      now
    );
    return false;
  }

  /**
   * Only the service's own check decides about service. Offers what `languages`
   * still names. Returns true when this takes the runner out of service.
   */
  private checkFailed(now: number, languages: JudgeLanguage[]) {
    const gate = this.gate();
    if (!gate.enabled) return false;
    const faults = gate.faults + 1;
    const wait = RETRY_CHECK_MS[Math.min(faults, RETRY_CHECK_MS.length) - 1];
    this.storage.query(
      `UPDATE judge_gate SET faults = ?, languages = ?, next_check_at = ?,
         checked_at = ?
       WHERE singleton = 1`,
      faults,
      languages.join(','),
      now + (wait ?? 0),
      now
    );
    return gate.languages !== '' && !languages.length;
  }

  /**
   * A learner's job met a fault. That may be the job's doing, so it only brings
   * the next check forward, to at most one in five minutes: every check costs a
   * start. The waits after a failed check stay, and only one check runs at once.
   */
  jobFaulted(now: number) {
    this.storage.query(
      `UPDATE judge_gate
       SET next_check_at = MIN(next_check_at, MAX(?, checked_at + ?))
       WHERE singleton = 1 AND enabled = 1 AND faults = 0`,
      now,
      EXTRA_CHECK_MS
    );
  }

  release(runId: string) {
    this.storage.query(
      'UPDATE judge_runs SET slot = NULL WHERE run_id = ?',
      runId
    );
  }

  delivered(runId: string) {
    this.storage.query(
      'UPDATE judge_runs SET delivered = 1 WHERE run_id = ?',
      runId
    );
  }

  reported(runId: string) {
    this.storage.query(
      'UPDATE judge_runs SET reported = 1 WHERE run_id = ?',
      runId
    );
  }

  /** Counts how often one abandoned row was worked on. */
  attempt(runId: string) {
    this.storage.query(
      'UPDATE judge_runs SET attempts = attempts + 1 WHERE run_id = ?',
      runId
    );
  }
}
