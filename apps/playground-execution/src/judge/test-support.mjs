import { Buffer } from 'node:buffer';
import { DatabaseSync } from 'node:sqlite';

export const RUN = (n) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

/** A Durable Object's SQL interface over an in-memory database. */
export function sqlStorage(db = new DatabaseSync(':memory:')) {
  const exec = (sql, ...params) => db.prepare(sql).all(...params);
  return {
    db,
    query: exec,
    transaction(callback) {
      db.exec('BEGIN');
      try {
        const result = callback();
        db.exec('COMMIT');
        return result;
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
  };
}

export const payload = (overrides = {}) => ({
  language: 'python',
  source: 'print(input())',
  cases: [{ input: 'a\n', expected: 'a', visible: true }],
  ...overrides,
});

export const command = (job) => [
  '__ttr_judge_v1__',
  Buffer.from(JSON.stringify(job)).toString('base64url'),
];

export const exited = (stdout, overrides = {}) => ({
  exitCode: 0,
  outcome: 'exited',
  stdout,
  stderr: '',
  durationMs: 12,
  ...overrides,
});

/** Settles everything already started without waiting for real timers. */
export async function settle() {
  for (let turn = 0; turn < 50; turn += 1)
    await new Promise((resolve) => setImmediate(resolve));
}

/** A container whose launcher answers with `respond(input)`. */
export function fakeContainer(
  respond,
  { exitCode = 0, immortal = false } = {}
) {
  return {
    running: false,
    images: { toolchain: 'fixture-digest' },
    starts: [],
    inputs: [],
    destroys: 0,
    start(options) {
      this.starts.push(options);
      this.running = true;
    },
    async setInactivityTimeout() {},
    async exec(_command, options) {
      const input = await new Response(options.stdin).json();
      this.inputs.push(input);
      const answer = await respond(input);
      return {
        stdout: new Blob([JSON.stringify(answer)]).stream(),
        exitCode: Promise.resolve(exitCode),
      };
    },
    async destroy() {
      this.destroys += 1;
      if (!immortal) this.running = false;
    },
  };
}

// Delivery waits pass at once; the loop itself is driven by hand.
globalThis.scheduler = {
  wait: () => new Promise((resolve) => setImmediate(resolve)),
};

/** The parts of a Durable Object's context the judge uses. */
export function objectContext(container) {
  const { db, query, transaction } = sqlStorage();
  const values = new Map();
  let alarm = null;
  const storage = {
    sql: { exec: query },
    transactionSync: transaction,
    kv: {
      get: (key) => values.get(key),
      put: (key, value) => values.set(key, value),
    },
    get: async (key) => values.get(key),
    put: async (key, value) => void values.set(key, value),
    delete: async (key) => values.delete(key),
    setAlarm: async (at) => void (alarm = at),
    getAlarm: async () => alarm,
    deleteAlarm: async () => void (alarm = null),
    transaction: (callback) => callback(storage),
  };
  return {
    db,
    ctx: {
      storage,
      container,
      waitUntil() {},
      blockConcurrencyWhile: (callback) => callback(),
      abort() {},
    },
    takeAlarm() {
      const at = alarm;
      alarm = null;
      return at;
    },
    alarm: () => alarm,
  };
}
