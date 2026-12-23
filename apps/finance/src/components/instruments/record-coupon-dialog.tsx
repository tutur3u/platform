'use client';

import { todayIn } from '@tuturuuu/finance-core/instruments';
import { Alert, AlertDescription } from '@tuturuuu/ui/alert';
import { Button } from '@tuturuuu/ui/button';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@tuturuuu/ui/dialog';
import { Input } from '@tuturuuu/ui/input';
import { Label } from '@tuturuuu/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@tuturuuu/ui/select';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { AmountInput } from './amount-input';
import { instrumentsUrl } from './api';
import type {
  InstrumentLotRow,
  InstrumentProduct,
  WalletOption,
} from './types';
import { walletsInCurrency } from './wallet-options';
import {
  CentsNotice,
  hasCents,
  parseWholeAmount,
  useCentsRefusal,
} from './whole-amounts';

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
    <Dialog open onOpenChange={form.onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('dialogs.record_coupon_title')}</DialogTitle>
        </DialogHeader>
        {/* Keyed by lot, so nothing typed for one lot reaches another. */}
        <RecordCouponForm key={lot.id} lot={lot} {...form} />
      </DialogContent>
    </Dialog>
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
  const centsRefusal = useCentsRefusal();
  const [payDate, setPayDate] = useState(() => todayIn());
  const [amountPerCert, setAmountPerCert] = useState<number>();
  const [receivingWalletId, setReceivingWalletId] = useState('');
  const [receiptDesc, setReceiptDesc] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // One id for as long as this form is open, so sending it again after a
  // dropped reply cannot record a second entry.
  const [requestId] = useState(() => crypto.randomUUID());

  const currency = products.find((p) => p.id === lot.product_id)?.currency;
  const payableWallets = walletsInCurrency(wallets, currency);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (hasCents(currency)) return;
    const amount = parseWholeAmount(amountPerCert);
    if (!amount) {
      setError(t('errors.whole_amount'));
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const payload = {
        pay_date: payDate,
        amount_per_certificate: amount,
        receiving_wallet_id:
          receivingWalletId && receivingWalletId !== 'none'
            ? receivingWalletId
            : null,
        source: receiptDesc.trim() ? 'receipt' : 'manual',
        status: 'received',
        receipt_description: receiptDesc.trim() || null,
      };
      const res = await fetch(instrumentsUrl(wsId, `lots/${lot.id}/coupons`), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ id: requestId, ...payload }),
      });
      if (!res.ok) {
        const body = await res.json();
        setError(
          res.status === 409
            ? (body?.message ?? t('errors.idempotency_conflict'))
            : (centsRefusal(body) ?? body?.message ?? t('errors.action_failed'))
        );
      } else {
        onOpenChange(false);
        await onRecorded();
      }
    } catch {
      setError(t('errors.action_failed'));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-3">
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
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
            maximumFractionDigits={2}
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
        <Label>{t('dialogs.receiving_wallet_label')}</Label>
        <Select value={receivingWalletId} onValueChange={setReceivingWalletId}>
          <SelectTrigger>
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
