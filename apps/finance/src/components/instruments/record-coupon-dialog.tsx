'use client';

import { todayIn } from '@tuturuuu/finance-core/instruments';
import { Button } from '@tuturuuu/ui/button';
import { DialogFooter } from '@tuturuuu/ui/dialog';
import { Input } from '@tuturuuu/ui/input';
import { Label } from '@tuturuuu/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@tuturuuu/ui/select';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { AmountInput } from './amount-input';
import { readAmount } from './amount-text';
import { FormError } from './form-error';
import { InstrumentDialog } from './instrument-dialog';
import type {
  InstrumentLotRow,
  InstrumentProduct,
  WalletOption,
} from './types';
import { useEntryForm } from './use-entry-form';
import { walletsInCurrency } from './wallet-options';
import { CentsNotice, hasCents } from './whole-amounts';

interface RecordCouponDialogProps {
  lot: InstrumentLotRow | null;
  onOpenChange: (open: boolean) => void;
  wsId: string;
  products: InstrumentProduct[];
  wallets: WalletOption[];
  onRecorded: () => Promise<void>;
}

export function RecordCouponDialog({ lot, ...form }: RecordCouponDialogProps) {
  const t = useTranslations('finance-instruments');
  if (!lot) return null;
  return (
    <InstrumentDialog
      open
      onOpenChange={form.onOpenChange}
      title={t('dialogs.record_coupon_title')}
    >
      {/* Keyed by lot, so nothing typed for one lot reaches another. */}
      <RecordCouponForm key={lot.id} lot={lot} {...form} />
    </InstrumentDialog>
  );
}

function RecordCouponForm({
  lot,
  onOpenChange,
  wsId,
  products,
  wallets,
  onRecorded,
}: RecordCouponDialogProps & { lot: InstrumentLotRow }) {
  const t = useTranslations('finance-instruments');
  const locale = useLocale();
  const [payDate, setPayDate] = useState(() => todayIn());
  const [amountPerCert, setAmountPerCert] = useState('');
  const [receivingWalletId, setReceivingWalletId] = useState('');
  const [receiptDesc, setReceiptDesc] = useState('');
  const { error, save, setError, submitting } = useEntryForm({
    onClose: () => onOpenChange(false),
    onSaved: onRecorded,
    path: `lots/${lot.id}/coupons`,
    wsId,
  });

  const currency = products.find((p) => p.id === lot.product_id)?.currency;
  const payableWallets = walletsInCurrency(wallets, currency);

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (hasCents(currency)) return;
    const { amount, problem } = readAmount(amountPerCert, locale);
    if (amount === null) {
      setError(t(`amounts.${problem ?? 'not_positive'}`));
      return;
    }
    void save({
      pay_date: payDate,
      amount_per_certificate: amount,
      receiving_wallet_id:
        receivingWalletId && receivingWalletId !== 'none'
          ? receivingWalletId
          : null,
      source: receiptDesc.trim() ? 'receipt' : 'manual',
      status: 'received',
      receipt_description: receiptDesc.trim() || null,
    });
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-3">
      <CentsNotice currency={currency} />
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1">
          <Label htmlFor="cp-date">{t('dialogs.coupon_pay_date_label')}</Label>
          <Input
            id="cp-date"
            type="date"
            value={payDate}
            onChange={(e) => setPayDate(e.target.value)}
            placeholder={t('dialogs.coupon_pay_date_placeholder')}
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor="cp-amt">{t('dialogs.coupon_per_cert_label')}</Label>
          <AmountInput
            id="cp-amt"
            currency={currency ?? 'VND'}
            required
            value={amountPerCert}
            onChange={setAmountPerCert}
            placeholder={t('dialogs.coupon_per_cert_placeholder', {
              currency: currency ?? '',
            })}
          />
        </div>
      </div>
      <div className="space-y-1">
        <Label htmlFor="cp-wallet">{t('dialogs.receiving_wallet_label')}</Label>
        <Select value={receivingWalletId} onValueChange={setReceivingWalletId}>
          <SelectTrigger id="cp-wallet">
            <SelectValue
              placeholder={t('dialogs.receiving_wallet_placeholder')}
            />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="none">
              {t('dialogs.receiving_wallet_placeholder')}
            </SelectItem>
            {payableWallets.map((w) => (
              <SelectItem key={w.id} value={w.id}>
                {w.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="space-y-1">
        <Label htmlFor="cp-desc">{t('dialogs.coupon_desc_label')}</Label>
        <Input
          id="cp-desc"
          value={receiptDesc}
          onChange={(e) => setReceiptDesc(e.target.value)}
          placeholder={t('dialogs.coupon_desc_placeholder')}
        />
      </div>
      <FormError message={error} />
      <DialogFooter>
        <Button
          type="button"
          variant="outline"
          onClick={() => onOpenChange(false)}
        >
          {t('actions.cancel')}
        </Button>
        <Button type="submit" disabled={submitting || hasCents(currency)}>
          {t('actions.submit')}
        </Button>
      </DialogFooter>
    </form>
  );
}
