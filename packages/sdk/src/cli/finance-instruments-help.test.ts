import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FlagValue } from './args';
import { runFinanceCommand } from './finance';
import { getHelpOutput } from './help';

vi.mock('./render', () => ({ render: vi.fn() }));

const createLot = vi.fn();

const add = (flags: Record<string, FlagValue>) =>
  runFinanceCommand({
    client: { finance: { instruments: { createLot } } } as never,
    flags: { date: '2026-01-10', product: 'p-1', qty: '3', ...flags },
    json: true,
    positionals: ['finance', 'instruments', 'lots', 'add'],
    workspaceId: 'ws-1',
  });
const sent = () => createLot.mock.calls[0]![1] as Record<string, unknown>;

describe('certificates in the CLI help', () => {
  it('are listed with the other finance commands', () => {
    expect(getHelpOutput('finance')).toContain('instruments [products|');
    expect(getHelpOutput('finance', 'transfers')).toContain(
      'ttr finance transfers [create|update|migrate]'
    );
  });

  it('have their own topic, with the switch and the price options', () => {
    const help = getHelpOutput('finance', 'instruments');
    for (const text of [
      'lots [list|get|add|sell|void|void-sale]',
      'ENABLE_FINANCE_INSTRUMENTS',
      '--price-paid',
      '--tier',
    ]) {
      expect(help).toContain(text);
    }
  });
});

describe('lots add', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.stubEnv('ENABLE_FINANCE_INSTRUMENTS', 'true');
    vi.spyOn(process.stderr, 'write').mockReturnValue(true);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it.each(['T2', 't2', '2'])('sends the price and tier %s', async (tier) => {
    await add({ 'price-paid': '304500000', tier });
    expect(sent()).toMatchObject({ price_paid: 304_500_000, tier_index: 1 });
  });

  it('links the payment and the deposit that already exist', async () => {
    await add({
      'link-from-transaction': 'tx-out',
      'link-transaction': 'tx-in',
    });
    expect(sent()).toMatchObject({
      funding_wallet_id: null,
      link_from_transaction_id: 'tx-out',
      link_to_transaction_id: 'tx-in',
    });
  });

  it.each(['link-from-transaction', 'link-transaction'])(
    'does not record a new payment beside --%s',
    async (link) => {
      await expect(add({ 'from-wallet': 'w-1', [link]: 'tx' })).rejects.toThrow(
        'not both'
      );
      expect(createLot).not.toHaveBeenCalled();
    }
  );

  it('names neither when they are left out', async () => {
    await add({});
    expect(sent()).not.toHaveProperty('price_paid');
    expect(sent()).not.toHaveProperty('tier_index');
  });

  it.each<[string, FlagValue]>([
    ['price-paid', '1.5'],
    ['price-paid', '0'],
    ['price-paid', '-3'],
    ['price-paid', '304,500,000'],
    ['price-paid', true],
    ['tier', 'T0'],
    ['tier', '11'],
    ['tier', 'two'],
    ['tier', true],
  ])('sends nothing for --%s %s', async (flag, value) => {
    await expect(add({ [flag]: value })).rejects.toThrow(`--${flag}`);
    expect(createLot).not.toHaveBeenCalled();
  });
});
