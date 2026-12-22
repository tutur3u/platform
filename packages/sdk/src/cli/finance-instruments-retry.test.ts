import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FinanceInstrumentsClient } from '../platform-finance-instruments';
import type { FlagValue } from './args';
import { runFinanceCommand } from './finance';

vi.mock('./render', () => ({ render: vi.fn() }));

const RETRY_ID = '16810000-0000-4000-8000-000000000999';

const api = {
  createLot: vi.fn(),
  disposeLot: vi.fn(),
  getLot: vi.fn(),
  getValue: vi.fn(),
  recordCoupon: vi.fn(),
  voidCoupon: vi.fn(),
  voidDisposal: vi.fn(),
  voidLot: vi.fn(),
};

let stderr = '';

function run(command: string, flags: Record<string, FlagValue>) {
  return runFinanceCommand({
    client: { finance: { instruments: api } } as never,
    flags,
    json: true,
    positionals: ['finance', 'instruments', ...command.split(' ')],
    workspaceId: 'ws-1',
  });
}

const SALE = {
  all: true,
  counterparty: 'Synthetic Buyer',
  date: '2026-12-01',
  'to-wallet': 'w-1',
  yes: true,
};

const WRITES = [
  ['lots add', { date: '2026-06-01', product: 'p-1', qty: '3' }, api.createLot],
  ['lots sell lot-1', SALE, api.disposeLot],
  [
    'coupons add lot-1',
    { amount: '4000', date: '2026-09-10' },
    api.recordCoupon,
  ],
] as const;

/** The request body is the last argument of every recording call. */
const sentId = (send: ReturnType<typeof vi.fn>, call = 0) =>
  (send.mock.calls[call]?.at(-1) as { id: string }).id;

describe('instruments CLI retries and voids', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.stubEnv('ENABLE_FINANCE_INSTRUMENTS', 'true');
    stderr = '';
    vi.spyOn(process.stderr, 'write').mockImplementation((text) => {
      stderr += String(text);
      return true;
    });
    api.getLot.mockResolvedValue({ lot: { disposals: [], quantity: 3 } });
    api.getValue.mockResolvedValue({
      lots: [{ breakdown: { proceeds: 1 }, lotId: 'lot-1', quantity: 3 }],
    });
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it.each(WRITES)(
    '%s prints its id before sending and how to retry a lost reply',
    async (command, flags, send) => {
      const lost = new TypeError('fetch failed');
      send.mockImplementation(async (...args: unknown[]) => {
        const { id } = args.at(-1) as { id: string };
        expect(stderr).toContain(`Request id: ${id}`);
        throw lost;
      });
      await expect(run(command, flags)).rejects.toBe(lost);
      expect(stderr).toContain(
        `run the same command with --id ${sentId(send)}`
      );

      send.mockResolvedValue({ id: sentId(send) });
      await run(command, { ...flags, id: sentId(send) });
      expect(sentId(send, 1)).toBe(sentId(send));
    }
  );

  it.each(WRITES)(
    '%s offers no retry when the server refused it',
    async (command, flags, send) => {
      send.mockRejectedValue(Object.assign(new Error('No'), { status: 400 }));
      await expect(run(command, flags)).rejects.toThrow('No');
      expect(stderr).not.toContain('run the same command');

      send.mockRejectedValue(Object.assign(new Error('Busy'), { status: 502 }));
      await expect(run(command, flags)).rejects.toThrow('Busy');
      expect(stderr).toContain('run the same command');
    }
  );

  it('replays a recorded sale although the sold lot can no longer be priced', async () => {
    api.getLot.mockResolvedValue({
      lot: { disposals: [{ id: RETRY_ID }], quantity: 3, status: 'sold' },
    });
    api.getValue.mockRejectedValue(new Error('Resource not found'));
    await run('lots sell lot-1', { ...SALE, id: RETRY_ID });
    expect(api.disposeLot).toHaveBeenCalledTimes(1);
    expect(sentId(api.disposeLot)).toBe(RETRY_ID);

    await expect(run('lots sell lot-1', SALE)).rejects.toThrow('not found');
    await expect(
      run('lots sell lot-1', { ...SALE, id: RETRY_ID.replace('9', '8') })
    ).rejects.toThrow('not found');
    expect(api.disposeLot).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['lots void lot-1', {}, api.voidLot, ['ws-1', 'lot-1']],
    [
      'lots void-sale lot-1',
      { sale: 's-1' },
      api.voidDisposal,
      ['ws-1', 'lot-1', 's-1'],
    ],
    [
      'coupons void lot-1',
      { coupon: 'c-1' },
      api.voidCoupon,
      ['ws-1', 'lot-1', 'c-1'],
    ],
  ] as const)('%s needs --yes', async (command, flags, send, sent) => {
    await expect(run(command, flags)).rejects.toThrow('--yes');
    await run(command, { ...flags, 'dry-run': true, yes: true });
    expect(send).not.toHaveBeenCalled();
    await run(command, { ...flags, yes: true });
    expect(send.mock.calls).toEqual([sent]);
  });

  it('refuses a void that does not name its record', async () => {
    await expect(run('lots void', { yes: true })).rejects.toThrow('lot id');
    await expect(run('lots void-sale lot-1', { yes: true })).rejects.toThrow(
      '--sale'
    );
    await expect(run('coupons void lot-1', { yes: true })).rejects.toThrow(
      '--coupon'
    );
  });
});

describe('FinanceInstrumentsClient voids', () => {
  it('sends each void to its own endpoint', async () => {
    const fetchMock = vi.fn(
      async (_url: RequestInfo | URL, _init?: RequestInit) =>
        Response.json({ ok: true })
    );
    const client = new FinanceInstrumentsClient({
      getFinanceClientOptions: () => ({
        baseUrl: 'http://finance.test',
        fetch: fetchMock,
      }),
    } as never);
    await client.voidLot('ws-1', 'lot-1');
    await client.voidDisposal('ws-1', 'lot-1', 's-1');
    await client.voidCoupon('ws-1', 'lot-1', 'c-1');

    const base = '/api/v1/workspaces/ws-1/finance/instruments/lots/lot-1';
    expect(
      fetchMock.mock.calls.map(([url, init]) => [
        init?.method,
        new URL(String(url)).pathname,
        init?.body,
      ])
    ).toEqual([
      ['DELETE', base, undefined],
      ['DELETE', `${base}/dispose`, JSON.stringify({ disposal_id: 's-1' })],
      ['DELETE', `${base}/coupons`, JSON.stringify({ coupon_id: 'c-1' })],
    ]);
  });
});
