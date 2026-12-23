import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FlagValue } from './args';
import { runFinanceCommand } from './finance';

/** Every method that records something. A read would be another name. */
const api = {
  createLot: vi.fn(),
  createProduct: vi.fn(),
  createRateTable: vi.fn(),
  link: vi.fn(),
  recordCoupon: vi.fn(),
  resolveCouponReview: vi.fn(),
  upsertSeries: vi.fn(),
};
let dir = '';
let file = '';
let stdout = '';
let stderr = '';

const run = (command: string, flags: Record<string, FlagValue>, json = true) =>
  runFinanceCommand({
    client: { finance: { instruments: api } } as never,
    flags,
    json,
    positionals: ['finance', 'instruments', ...command.split(' ')],
    workspaceId: 'ws-1',
  });

const ENTRIES = [
  [
    'products create',
    { 'holding-wallet': 'w-1', issuer: 'Synthetic Bank', name: 'CD' },
    api.createProduct,
    { issuer_name: 'Synthetic Bank' },
  ],
  [
    'series upsert',
    { code: 'S1', product: 'p-1' },
    api.upsertSeries,
    { series_code: 'S1' },
  ],
  [
    'rates create',
    { effective: '2026-01-01', file: 'rates', product: 'p-1' },
    api.createRateTable,
    { bands: [{ min_days: 1 }], status: 'draft' },
  ],
  [
    'lots add',
    { date: '2026-01-10', 'price-paid': '304500000', product: 'p-1', qty: '3' },
    api.createLot,
    { price_paid: 304_500_000, quantity: 3 },
  ],
  [
    'coupons add lot-1',
    { amount: '4000', date: '2026-03-10' },
    api.recordCoupon,
    { amount_per_certificate: 4000 },
  ],
  [
    'coupons add lot-1',
    { date: '2026-03-10', total: '10' },
    api.recordCoupon,
    { amount_total: 10 },
  ],
  [
    'links add',
    { difference: '20', purchase: 'lot-1,lot-2', transaction: 'tx-1' },
    api.link,
    {
      confirmed_rest: 20,
      entry_ids: ['lot-1', 'lot-2'],
      replaces_transaction_id: null,
      role: 'purchase_out',
      transaction_id: 'tx-1',
    },
  ],
  [
    'coupons review lot-1',
    { confirm: true, coupon: 'c-1' },
    api.resolveCouponReview,
    { decision: 'confirm_received' },
  ],
] as const;
const withFile = (flags: Record<string, FlagValue>) =>
  flags.file ? { ...flags, file } : flags;

describe('--dry-run on certificate entries', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.stubEnv('ENABLE_FINANCE_INSTRUMENTS', 'true');
    dir = mkdtempSync(join(tmpdir(), 'ttr-dry-run-'));
    file = join(dir, 'rates.json');
    writeFileSync(file, JSON.stringify({ bands: [{ min_days: 1 }] }));
    stdout = '';
    stderr = '';
    vi.spyOn(process.stdout, 'write').mockImplementation((text) => {
      stdout += String(text);
      return true;
    });
    vi.spyOn(process.stderr, 'write').mockImplementation((text) => {
      stderr += String(text);
      return true;
    });
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    rmSync(dir, { force: true, recursive: true });
  });

  it.each(ENTRIES)(
    '%s shows what it would send and sends nothing',
    async (command, flags, send, request) => {
      for (const json of [true, false]) {
        stdout = '';
        await run(command, { ...withFile(flags), 'dry-run': true }, json);
        expect(JSON.parse(stdout)).toMatchObject({ dryRun: true, request });
      }
      for (const method of Object.values(api)) {
        expect(method).not.toHaveBeenCalled();
      }
      expect(stderr).toContain('nothing was sent or recorded');
      expect(stderr).not.toContain('Request id');

      send.mockResolvedValue({ id: 'x' });
      await run(command, withFile(flags));
      expect(send).toHaveBeenCalledTimes(1);
      expect(send.mock.calls[0]!.at(-1)).toMatchObject(request);
    }
  );

  it.each(ENTRIES)(
    '%s refuses a dry run with a value instead of recording',
    async (command, flags, send) => {
      await expect(
        run(command, { ...withFile(flags), 'dry-run': 'lot-1' })
      ).rejects.toThrow('--dry-run');
      expect(send).not.toHaveBeenCalled();
    }
  );

  it('says how to turn the commands on, and only with the exact value', async () => {
    for (const value of ['', '1', 'TRUE']) {
      vi.stubEnv('ENABLE_FINANCE_INSTRUMENTS', value);
      await expect(run('lots list', {})).rejects.toThrow(
        'ENABLE_FINANCE_INSTRUMENTS=true ttr finance instruments lots list'
      );
    }
  });
});
