'use client';

import { Button } from '@tuturuuu/ui/button';
import { Input } from '@tuturuuu/ui/input';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import type { BonusAttempt } from './balance-bonus-request';

/**
 * Edits one balance's bonus attempt. The attempt and its request id live in
 * the tab (useBalanceBonus), so closing or unmounting this row keeps them;
 * nothing here can change while a write is in flight. Large amounts ask for
 * the amount to be typed again.
 */
export function BalanceBonusEditor({
  attempt,
  busy,
  onAmountChange,
  onSubmit,
  onClose,
}: {
  attempt: BonusAttempt;
  busy: boolean;
  onAmountChange: (amount: string) => void;
  onSubmit: () => void;
  onClose: () => void;
}) {
  const t = useTranslations('ai-credits-admin');
  const [typed, setTyped] = useState('');

  const amount = Number(attempt.amount);
  const ready = attempt.amount.trim() !== '' && amount > 0;
  const confirmed =
    !attempt.confirming || typed.trim() === attempt.amount.trim();

  return (
    <div className="flex flex-wrap items-center justify-end gap-1">
      <Input
        type="number"
        step="0.0001"
        value={attempt.amount}
        onChange={(e) => onAmountChange(e.target.value)}
        disabled={busy}
        placeholder={String(t('bonus_amount_placeholder'))}
        aria-label={String(t('bonus_amount_placeholder'))}
        className="h-8 w-24"
      />
      {attempt.confirming && (
        <Input
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          autoComplete="off"
          disabled={busy}
          placeholder={String(t('bonus_confirm_placeholder'))}
          aria-label={String(
            t('bonus_confirm_large', { amount: attempt.amount.trim() })
          )}
          className="h-8 w-36"
        />
      )}
      <Button
        size="sm"
        variant="outline"
        disabled={!ready || !confirmed || busy}
        onClick={onSubmit}
      >
        {attempt.confirming ? t('bonus_confirm') : t('add')}
      </Button>
      <Button size="sm" variant="ghost" disabled={busy} onClick={onClose}>
        {t('cancel')}
      </Button>
    </div>
  );
}
