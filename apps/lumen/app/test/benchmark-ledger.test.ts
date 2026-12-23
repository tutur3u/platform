import { afterAll, beforeEach, describe, expect, test, setSystemTime } from 'bun:test';
import { Database } from 'bun:sqlite';
import { chmodSync, mkdirSync, statSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { Ledger } from '../tools/benchmark/ledger';
import { highestCost, NANO, PAID_MODELS, type PaidModel, priceOf, realCost, showDollars } from '../tools/benchmark/prices';
import { temporaryHome } from './helpers';

const NOW = Date.parse('2026-12-23T03:00:00Z');
const { home, cleanup } = temporaryHome();
afterAll(cleanup);
let count = 0, folder = '';
beforeEach(() => { folder = join(home, `spending-${count += 1}`); });

const cents = (value: number) => value * NANO / 100;
const open = (limit = 100, earlier = 0) => Ledger.create({ limit: cents(limit), earlier: cents(earlier), folder });
const code = (action: () => unknown): string | undefined => { try { action(); } catch (error) { return (error as { code?: string }).code ?? (error as Error).name; } };
const reserve = (ledger: Ledger, value: number) => ledger.reserve({ run: 'r', model: 'm', most: cents(value) });
const file = () => join(folder, 'spending.sqlite');

/** Another process that uses the same ledger. */
const child = (script: string) => Bun.spawn([process.execPath, '-e', `import { Ledger } from ${JSON.stringify(resolve(import.meta.dir, '../tools/benchmark/ledger.ts'))};
  const ledger = Ledger.open(${JSON.stringify(folder)}); ${script}`], { stdout: 'pipe', stderr: 'pipe' });

describe('the spending limit', () => {
  test('refuses what would pass it, to the last billionth', () => {
    const ledger = open(100);
    reserve(ledger, 60);
    expect(code(() => reserve(ledger, 41))).toBe('limit');
    expect(code(() => ledger.reserve({ run: 'r', model: 'm', most: cents(40) + 1 }))).toBe('limit');
    reserve(ledger, 40);
    expect(code(() => ledger.reserve({ run: 'r', model: 'm', most: 1 }))).toBe('limit');
    expect(ledger.spending()).toMatchObject({ counted: cents(100), left: 0, requests: 2 });
    ledger.close();
  });

  test('counts a request at its highest cost until its real cost is known, and settles once', () => {
    const ledger = open(100);
    const request = reserve(ledger, 80);
    expect(code(() => reserve(ledger, 30))).toBe('limit');
    ledger.settle(request, cents(10));
    expect(ledger.spending()).toMatchObject({ counted: cents(10), unsettled: 0 });
    expect(() => ledger.settle(request, cents(1))).toThrow();
    expect(() => ledger.settle(999, cents(1))).toThrow();
    expect(ledger.spending().counted).toBe(cents(10));
    for (const cost of [0, -1, 0.5, Number.NaN, Number.POSITIVE_INFINITY]) expect(code(() => ledger.settle(reserve(ledger, 1), cost))).toBe('cost');
    expect(ledger.spending()).toMatchObject({ counted: cents(15), unsettled: cents(5) });
    ledger.close();
  });

  test('stops everything once a request cost more than the most it could cost', () => {
    const ledger = open(100);
    expect(code(() => ledger.settle(reserve(ledger, 1), cents(2)))).toBe('price');
    expect(ledger.spending()).toMatchObject({ counted: cents(2), exceeded: true });
    expect(code(() => reserve(ledger, 1))).toBe('price');
    ledger.close();
    const again = Ledger.open(folder);
    expect(code(() => reserve(again, 1))).toBe('price');
    again.close();
  });

  test('has no built-in amount, and the one that was set cannot be changed', () => {
    for (const limit of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, undefined as never]) expect(code(() => Ledger.create({ limit, earlier: 0, folder }))).toBe('limit');
    expect(code(() => Ledger.create({ limit: 1, earlier: Number.NaN, folder }))).toBe('limit');
    const ledger = open(2_500, 2_400);
    expect(code(() => reserve(ledger, 101))).toBe('limit');
    reserve(ledger, 100);
    ledger.close();
    const db = new Database(file());
    for (const most of [1, cents(1_000_000)]) expect(() => db.run('UPDATE budget SET most = ?', [most])).toThrow();
    expect(() => db.run('INSERT INTO budget (id, most, earlier, opened) VALUES (2, 1, 0, \'\')')).toThrow();
    expect(() => db.run('DELETE FROM budget')).toThrow();
    expect(() => db.run('DELETE FROM requests')).toThrow();
    expect(() => db.run('UPDATE requests SET reserved = 1')).toThrow();
    db.close();
  });

  test('a ledger whose table also names a highest limit stays open, and its own limit holds', () => {
    open(500).close();
    const db = new Database(file()), made = db.query("SELECT sql FROM sqlite_schema WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' ORDER BY type DESC").all() as { sql: string }[];
    const row = db.query('SELECT * FROM budget').get() as { most: number; opened: string };
    db.close();
    unlinkSync(file());
    writeFileSync(file(), '', { mode: 0o600 });
    const older = new Database(file());
    for (const { sql } of made.sort((a, b) => Number(/^CREATE TRIGGER/.test(a.sql)) - Number(/^CREATE TRIGGER/.test(b.sql)))) older.run(sql.replace('CHECK (most > 0)', 'CHECK (most > 0 AND most <= 70000000000)'));
    older.run('INSERT INTO budget (id, most, earlier, opened) VALUES (1, ?, 0, ?)', [row.most, row.opened]);
    older.run('PRAGMA user_version = 1');
    expect((older.query("SELECT sql FROM sqlite_schema WHERE name = 'budget'").get() as { sql: string }).sql).toContain('70000000000');
    older.close();
    const ledger = Ledger.open(folder);
    expect(ledger.spending().limit).toBe(cents(500));
    expect(code(() => reserve(ledger, 501))).toBe('limit');
    reserve(ledger, 500);
    ledger.close();
  });

  test('is not started twice, and nothing paid runs without it', () => {
    expect(code(() => Ledger.open(folder))).toBe('ledger');
    open().close();
    expect(code(() => open())).toBe('ledger');
    unlinkSync(file());
    expect(code(() => Ledger.open(folder))).toBe('ledger');
    writeFileSync(file(), 'not a ledger', { mode: 0o600 });
    expect(code(() => Ledger.open(folder))).toBe('ledger');
    unlinkSync(file());
    writeFileSync(file(), '', { mode: 0o600 });
    expect(code(() => Ledger.open(folder))).toBe('ledger');
  });

  test('is refused once a request was taken out of it, or one of its rules', () => {
    const ledger = open();
    reserve(ledger, 1);
    reserve(ledger, 2);
    ledger.close();
    Ledger.open(folder).close();
    const db = new Database(file()), { sql } = db.query("SELECT sql FROM sqlite_schema WHERE name = 'requests_kept'").get() as { sql: string };
    db.run('DROP TRIGGER requests_kept');
    expect(code(() => Ledger.open(folder))).toBe('ledger');
    db.run(sql);
    Ledger.open(folder).close();
    db.run('DROP TRIGGER requests_kept');
    db.run('DELETE FROM requests WHERE id = 1');
    db.run(sql);
    db.close();
    expect(code(() => Ledger.open(folder))).toBe('ledger');
  });

  test('nothing is counted on a clock that was set back, as an older price could hold again', () => {
    const ledger = open();
    reserve(ledger, 1);
    const now = Date.now();
    setSystemTime(now - 30 * 60_000);
    try {
      reserve(ledger, 1);
      setSystemTime(now - 2 * 3_600_000);
      expect(code(() => reserve(ledger, 1))).toBe('clock');
    } finally {
      setSystemTime();
    }
    expect(ledger.spending().requests).toBe(2);
    ledger.close();
  });

  test('is kept where only its owner can read it, and not where a changed HOME points', () => {
    open().close();
    expect(statSync(folder).mode & 0o777).toBe(0o700);
    expect(statSync(file()).mode & 0o777).toBe(0o600);
    chmodSync(file(), 0o644);
    expect(code(() => Ledger.open(folder))).toBe('ledger');
    chmodSync(file(), 0o600);
    chmodSync(folder, 0o755);
    expect(code(() => Ledger.open(folder))).toBe('folder');
    chmodSync(folder, 0o700);
    const link = `${folder}-link`;
    symlinkSync(folder, link);
    expect(code(() => Ledger.open(link))).toBe('folder');
    // Asked of programs started with another HOME, as one that is running keeps the one it had.
    const [normal, ...changed] = [{}, { HOME: home }, { HOME: home, USER: 'other', LOGNAME: 'other' }, { HOME: '' }].map((env) => Bun.spawnSync([process.execPath, '-e',
      `import { benchmarkFolder } from ${JSON.stringify(resolve(import.meta.dir, '../tools/benchmark/private-files.ts'))}; console.log(benchmarkFolder());`],
    { env: { ...process.env, ...env } }).stdout.toString().trim());
    expect(normal).toMatch(/^\/.+\/\.lumen-benchmark$/);
    expect(normal!.startsWith(home)).toBe(false);
    expect(changed).toEqual([normal!, normal!, normal!]);
  });

  test('holds when many processes ask at the same moment', async () => {
    open(100).close();
    // Eight processes want 20 times 3 cents each: 480 cents of a limit of 100.
    const runs = Array.from({ length: 8 }, () => child(`let done = 0;
      for (let i = 0; i < 20; i++) { try { ledger.reserve({ run: 'r', model: 'm', most: ${cents(3)} }); done++; } catch (error) { if (error.code !== 'limit') throw error; } }
      console.log(done);`));
    const done = await Promise.all(runs.map(async (run) => { expect(await run.exited).toBe(0); return Number(await new Response(run.stdout).text()); }));
    expect(done.reduce((a, b) => a + b, 0)).toBe(33);
    const ledger = Ledger.open(folder);
    expect(ledger.spending()).toMatchObject({ requests: 33, counted: cents(99) });
    ledger.close();
  });

  test('keeps counting a request whose program was ended in the middle', async () => {
    open(100).close();
    const run = child(`ledger.reserve({ run: 'r', model: 'm', most: ${cents(70)} }); process.kill(process.pid, 'SIGKILL');`);
    await run.exited;
    expect(run.signalCode).toBe('SIGKILL');
    const ledger = Ledger.open(folder);
    expect(ledger.spending()).toMatchObject({ counted: cents(70), unsettled: cents(70) });
    expect(code(() => reserve(ledger, 31))).toBe('limit');
    ledger.close();
  });
});

describe('prices', () => {
  const luna = PAID_MODELS[0]!;
  const priced = (changes: Partial<PaidModel>) => () => priceOf(luna.id, NOW, [{ ...luna, ...changes }]);

  test('no price, an impossible price or an old one means no request', () => {
    expect(code(() => priceOf('gpt-unknown', NOW))).toBe('NoPrice');
    for (const wrong of [0, -1, Number.NaN, 0.5]) expect(code(priced({ rates: [{ ...luna.rates[0]!, output: wrong }] }))).toBe('NoPrice');
    expect(code(priced({ rates: [] }))).toBe('NoPrice');
    expect(code(priced({ rates: [{ ...luna.rates[0]!, since: '2027-02-01' }] }))).toBe('NoPrice');
    expect(code(priced({ checked: 'soon' }))).toBe('NoPrice');
    expect(code(() => priceOf(luna.id, Date.parse('2027-02-01T00:00:00Z')))).toBe('NoPrice');
    expect(code(() => priceOf(luna.id, Date.parse('2026-12-01T00:00:00Z')))).toBe('NoPrice');
    for (const [bytes, most] of [[0, 1], [1, 0], [Number.NaN, 1], [1, Number.NaN], [luna.inputLimit, 1]] as const) expect(code(() => highestCost(priceOf(luna.id, NOW), bytes, most))).toBe('NoPrice');
  });

  test('uses the higher Gemini price from the last day of 2026', () => {
    expect(priceOf('gemini-3.8-flash', NOW).output).toBe(3_750);
    expect(priceOf('gemini-3.8-flash', Date.parse('2026-12-31T12:00:00Z')).output).toBe(7_500);
  });

  test('the highest cost is never less than the real one', () => {
    for (const { id } of PAID_MODELS) {
      const price = priceOf(id, NOW), most = highestCost(price, 2_000, 500), output = price.model.outputCeiling ?? 500;
      for (const [cacheRead, cacheWrite] of [[0, 0], [0, 3_024], [3_024, 0], [0, null]] as const) {
        const real = realCost(price, { input: 3_024, cacheRead, cacheWrite, output });
        expect(real).toBeGreaterThan(0);
        expect(real).toBeLessThanOrEqual(most);
      }
    }
    // Reported to pass the limit in the request, so only the model's own limit counts.
    expect(highestCost(priceOf('gemini-3.8-flash', NOW), 1, 1)).toBeGreaterThanOrEqual(65_536 * 3_750);
  });

  test('a count that makes no sense gives no cost', () => {
    const price = priceOf(luna.id, NOW), usage = { input: 100, cacheRead: 0, cacheWrite: 0, output: 10 };
    expect(realCost(price, usage)).toBe(100 * 100 + 10 * 500);
    for (const change of [{ input: 0 }, { output: 0 }, { input: -1 }, { output: 1.5 }, { cacheRead: 101 }, { cacheWrite: -1 }, { input: Number.NaN }]) expect(realCost(price, { ...usage, ...change })).toBeUndefined();
    expect(showDollars(1)).toBe('US$0.0001');
  });
});

test('the folder is refused when it is a file', () => {
  mkdirSync(home, { recursive: true });
  writeFileSync(folder, 'x');
  expect(() => open()).toThrow();
});
