import { describe, expect, it } from 'vitest';
import { summarizeCheckpointTotals, normalizeCheckpoint } from './helpers';
import {
  walletCheckpointBatchCreateSchema,
  walletCheckpointCreateSchema,
  walletCheckpointUpdateSchema,
} from './schema';

const walletId = '00000000-0000-0000-0000-000000000001';

describe('wallet checkpoint payloads', () => {
  it.each(['', '   ', 'abc', 'Infinity'])(
    'rejects %j as a balance on every write',
    (actual_balance) => {
      expect(
        walletCheckpointCreateSchema.safeParse({ actual_balance }).success
      ).toBe(false);
      expect(
        walletCheckpointUpdateSchema.safeParse({ actual_balance }).success
      ).toBe(false);
      expect(
        walletCheckpointBatchCreateSchema.safeParse({
          entries: [{ actual_balance, wallet_id: walletId }],
        }).success
      ).toBe(false);
    }
  );

  it.each([
    ['0', 0],
    [' -12.5 ', -12.5],
    [-5000, -5000],
  ])('accepts %j as a balance', (actual_balance, expected) => {
    expect(walletCheckpointCreateSchema.parse({ actual_balance })).toEqual({
      actual_balance: expected,
      note: null,
    });
  });

  it('separates an omitted note from an explicit clear on update', () => {
    expect(walletCheckpointUpdateSchema.parse({ actual_balance: 5 })).toEqual({
      actual_balance: 5,
    });
    for (const note of [null, '  '])
      expect(walletCheckpointUpdateSchema.parse({ note })).toEqual({
        note: null,
      });
    expect(walletCheckpointUpdateSchema.safeParse({}).success).toBe(false);
  });
});

describe('wallet checkpoint totals', () => {
  it('never mixes currencies and keeps negative balances signed', () => {
    const row = (currency: string, actual: string, ledger: string) =>
      normalizeCheckpoint({
        actual_balance: actual,
        checked_at: '2026-11-30T17:00:00Z',
        created_at: '2026-11-30T17:00:00Z',
        created_by: null,
        currency,
        id: currency + actual,
        ledger_balance: ledger,
        note: null,
        updated_at: '2026-11-30T17:00:00Z',
        wallet_id: walletId,
      });
    expect(summarizeCheckpointTotals([])).toEqual([]);
    expect(
      summarizeCheckpointTotals([
        row('VND', '-5000', '1000'),
        row('USD', '10.5', '10'),
        row('VND', '2000', '-1000'),
      ])
    ).toEqual([
      {
        actual_total: 10.5,
        checkpoint_count: 1,
        currency: 'USD',
        ledger_total: 10,
        variance_total: 0.5,
      },
      {
        actual_total: -3000,
        checkpoint_count: 2,
        currency: 'VND',
        ledger_total: 0,
        variance_total: -3000,
      },
    ]);
  });
});
