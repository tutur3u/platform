import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FinanceInstrumentsClient } from '../platform-finance-instruments';
import type { FlagValue } from './args';
import { runFinanceCommand } from './finance';

const api = { link: vi.fn(), recordCoupon: vi.fn() };
const run = (command: string, flags: Record<string, FlagValue>) =>
  runFinanceCommand({
    client: { finance: { instruments: api } } as never,
    flags,
    json: true,
    positionals: ['finance', 'instruments', ...command.split(' ')],
    workspaceId: 'ws-1',
  });

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv('ENABLE_FINANCE_INSTRUMENTS', 'true');
  vi.spyOn(process.stdout, 'write').mockReturnValue(true);
  vi.spyOn(process.stderr, 'write').mockReturnValue(true);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe('links', () => {
  it.each([
    ['purchase', 'purchase_out'],
    ['deposit', 'purchase_in'],
    ['coupon', 'coupon'],
  ])('adds one for a %s', async (kind, role) => {
    await run('links add', {
      [kind]: 'a, b',
      replaces: 'tx-0',
      transaction: 'tx-1',
    });
    expect(api.link).toHaveBeenCalledExactlyOnceWith('ws-1', {
      entry_ids: ['a', 'b'],
      replaces_transaction_id: 'tx-0',
      role,
      transaction_id: 'tx-1',
    });
  });

  it('takes one off only with --yes', async () => {
    const flags = { purchase: 'a', transaction: 'tx-1' };
    await expect(run('links remove', flags)).rejects.toThrow('--yes');
    await run('links remove', { ...flags, 'dry-run': true });
    expect(api.link).not.toHaveBeenCalled();
    await run('links remove', { ...flags, yes: true });
    expect(api.link).toHaveBeenCalledExactlyOnceWith('ws-1', {
      entry_ids: ['a'],
      replaces_transaction_id: 'tx-1',
      role: 'purchase_out',
      transaction_id: null,
    });
  });

  it.each<[string, Record<string, FlagValue>, string]>([
    ['links add', { purchase: 'a' }, '--transaction'],
    ['links add', { transaction: 'tx-1' }, 'Use one of --purchase'],
    [
      'links add',
      { coupon: 'c', purchase: 'a', transaction: 'tx-1' },
      'Use one of --purchase',
    ],
    ['links remove', { purchase: 'a', yes: true }, '--transaction'],
    ['links swap', {}, 'Unknown instruments links action'],
  ])('refuses %s %j', async (command, flags, message) => {
    await expect(run(command, flags)).rejects.toThrow(message);
    expect(api.link).not.toHaveBeenCalled();
  });

  it('are sent to their own address', async () => {
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) =>
      Response.json({ changed: 1 })
    );
    const client = new FinanceInstrumentsClient({
      getFinanceClientOptions: () => ({
        baseUrl: 'http://finance.test',
        fetch: fetchMock,
      }),
    } as never);
    await client.link('ws/1', { role: 'coupon' });
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toContain('/api/v1/workspaces/ws%2F1/finance/instruments/links');
    expect(init).toMatchObject({ body: '{"role":"coupon"}', method: 'POST' });
  });
});

describe('coupons add', () => {
  it.each([{}, { amount: '3', total: '9' }])(
    'takes one amount, not %j',
    async (amounts) => {
      await expect(
        run('coupons add lot-1', { date: '2026-03-10', ...amounts })
      ).rejects.toThrow('either --amount for one certificate or --total');
      expect(api.recordCoupon).not.toHaveBeenCalled();
    }
  );
});
