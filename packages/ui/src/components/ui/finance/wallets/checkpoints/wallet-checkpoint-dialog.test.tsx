import type { WalletCheckpoint } from '@tuturuuu/internal-api/finance';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { WalletCheckpointDialog } from './wallet-checkpoint-dialog';

vi.mock('next-intl', () => ({
  useTranslations: () => (key: string) => key,
}));

const checkpoint: WalletCheckpoint = {
  actual_balance: -250.5,
  checked_at: '2026-11-30T17:00:45.123Z',
  created_at: '2026-11-30T17:01:00.000Z',
  created_by: 'user-1',
  currency: 'USD',
  current_ledger_balance: -200,
  current_variance: -50.5,
  id: 'checkpoint-1',
  ledger_balance: -200,
  note: 'Month end',
  original_variance: -50.5,
  updated_at: '2026-11-30T17:01:00.000Z',
  wallet_id: 'wallet-1',
};

function open(existing?: WalletCheckpoint) {
  const onSubmit = vi.fn();
  render(
    <WalletCheckpointDialog
      checkpoint={existing}
      currency="USD"
      isPending={false}
      mode={existing ? 'edit' : 'create'}
      onOpenChange={vi.fn()}
      onSubmit={onSubmit}
      open
    />
  );
  return {
    amount: screen.getByLabelText('actual_balance_with_currency'),
    checkedAt: screen.getByLabelText('checked_at'),
    note: screen.getByLabelText('note'),
    onSubmit,
    save: screen.getByRole('button', { name: 'save_checkpoint' }),
  };
}

describe('WalletCheckpointDialog', () => {
  it('requires a typed amount and still accepts an explicit zero', () => {
    const { amount, onSubmit, save } = open();
    expect(save).toBeDisabled();
    for (const value of ['   ', 'abc', '1,000']) {
      fireEvent.change(amount, { target: { value } });
      expect(save).toBeDisabled();
    }
    fireEvent.change(amount, { target: { value: '0' } });
    fireEvent.click(save);
    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({ actual_balance: 0 })
    );
  });

  it('keeps the recorded instant when only the note of a negative balance changes', () => {
    const { note, onSubmit, save } = open(checkpoint);
    fireEvent.change(note, { target: { value: 'Reviewed' } });
    fireEvent.click(save);
    expect(onSubmit).toHaveBeenCalledWith({
      actual_balance: -250.5,
      checked_at: checkpoint.checked_at,
      note: 'Reviewed',
    });
  });

  it('submits a newly picked minute', () => {
    const { checkedAt, onSubmit, save } = open(checkpoint);
    fireEvent.change(checkedAt, { target: { value: '2026-12-01T09:30' } });
    fireEvent.click(save);
    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({
        checked_at: new Date('2026-12-01T09:30').toISOString(),
      })
    );
  });
});
