'use client';

import { useQuery } from '@tanstack/react-query';
import { todayIn } from '@tuturuuu/finance-core/instruments';
import { Alert, AlertDescription } from '@tuturuuu/ui/alert';
import { Button } from '@tuturuuu/ui/button';
import { Checkbox } from '@tuturuuu/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@tuturuuu/ui/dialog';
import { useFinanceConfidentialVisibility } from '@tuturuuu/ui/finance/shared/charts/use-finance-confidential-visibility';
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
import { formatInstrumentMoney } from './format';
import { fetchSalePreview, SalePreview } from './sale-preview';
import type { InstrumentLotRow, InstrumentProduct, WalletOption } from './types';
import { walletsInCurrency } from './wallet-options';

interface SellLotDialogProps {
  lot: InstrumentLotRow | null;
  onOpenChange: (open: boolean) => void;
  wsId: string;
  products: InstrumentProduct[];
  wallets: WalletOption[];
  onSold: () => Promise<void>;
}

export function SellLotDialog({ lot, ...form }: SellLotDialogProps) {
  const t = useTranslations('finance-instruments');
  if (!lot) return null;
  return (
    <Dialog open onOpenChange={form.onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('dialogs.sell_title')}</DialogTitle>
        </DialogHeader>
        {/* Keyed by lot, so nothing typed for one lot reaches another. */}
        <SellLotForm key={lot.id} lot={lot} {...form} />
      </DialogContent>
    </Dialog>
  );
}

function SellLotForm({
  lot,
  onOpenChange,
  wsId,
  products,
  wallets,
  onSold,
}: SellLotDialogProps & { lot: InstrumentLotRow }) {
  const t = useTranslations('finance-instruments');
  const locale = useLocale();
  const { isConfidential: hideAmounts } = useFinanceConfidentialVisibility();
  const [mode, setMode] = useState<'one' | 'all'>('all');
  const [disposalDate, setDisposalDate] = useState(() => todayIn());
  const [counterparty, setCounterparty] = useState('');
  const [receivingWalletId, setReceivingWalletId] = useState('');
  const [receivedAmount, setReceivedAmount] = useState('');
  const [acceptBankFigure, setAcceptBankFigure] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // One id for as long as this form is open, so sending it again after a
  // dropped reply cannot record a second entry.
  const [requestId] = useState(() => crypto.randomUUID());

  const currency = products.find((p) => p.id === lot.product_id)?.currency;
  const payableWallets = walletsInCurrency(wallets, currency);
  const receivingWallet =
    payableWallets.find((w) => w.id === receivingWalletId) ?? payableWallets[0];
  const quantity = mode === 'one' ? 1 : lot.quantity;

  const preview = useQuery({
    // Priced again on every opening: a coupon recorded since changes it.
    gcTime: 0,
    queryFn: () => fetchSalePreview(wsId, lot.id, disposalDate, quantity),
    queryKey: ['instrument-sale-preview', wsId, lot.id, disposalDate, quantity],
    enabled: Boolean(disposalDate) && typeof quantity === 'number',
    refetchOnWindowFocus: false,
    retry: false,
    staleTime: 0,
  });
  const sale = preview.isFetching ? null : (preview.data ?? null);
  const money = (amount: number) =>
    formatInstrumentMoney(amount, locale, currency ?? 'VND', hideAmounts);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!sale || !receivingWallet) return;
    setSubmitting(true);
    setError(null);
    try {
      const payload = {
        disposal_date: disposalDate,
        quantity,
        counterparty_name: counterparty.trim(),
        receiving_wallet_id: receivingWallet.id,
        received_amount: receivedAmount.trim()
          ? Math.round(Number(receivedAmount))
          : null,
        accept_bank_figure: acceptBankFigure,
      };
      const res = await fetch(
        `/api/v1/workspaces/${wsId}/finance/instruments/lots/${lot.id}/dispose`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ id: requestId, ...payload }),
        }
      );
      if (!res.ok) {
        const body = await res.json();
        setError(
          res.status === 409
            ? (body?.message ?? t('errors.idempotency_conflict'))
            : (body?.message ?? t('errors.action_failed'))
        );
      } else {
        onOpenChange(false);
        await onSold();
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
          <div className="space-y-1">
            <Label>{t('dialogs.sell_mode_label')}</Label>
            <Select
              value={mode}
              onValueChange={(v) => setMode(v === 'one' ? 'one' : 'all')}
            >
              <SelectTrigger>
                <SelectValue placeholder={t('dialogs.sell_mode_placeholder')} />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="one">{t('dialogs.sell_one')}</SelectItem>
                <SelectItem value="all">
                  {t('dialogs.sell_all', { count: lot.quantity ?? 1 })}
                </SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <Label htmlFor="sell-date">
                {t('dialogs.disposal_date_label')}
              </Label>
              <Input
                id="sell-date"
                type="date"
                value={disposalDate}
                onChange={(e) => setDisposalDate(e.target.value)}
                placeholder={t('dialogs.disposal_date_placeholder')}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="sell-counterparty">
                {t('dialogs.counterparty_label')}
              </Label>
              <Input
                id="sell-counterparty"
                value={counterparty}
                onChange={(e) => setCounterparty(e.target.value)}
                placeholder={t('dialogs.counterparty_placeholder')}
              />
            </div>
          </div>
          <div className="space-y-1">
            <Label>{t('dialogs.receiving_wallet_label')}</Label>
            <Select
              value={receivingWallet?.id ?? ''}
              onValueChange={setReceivingWalletId}
            >
              <SelectTrigger>
                <SelectValue
                  placeholder={t('dialogs.receiving_wallet_placeholder')}
                />
              </SelectTrigger>
              <SelectContent>
                {payableWallets.map((w) => (
                  <SelectItem key={w.id} value={w.id}>
                    {w.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {!receivingWallet && (
              <p className="text-destructive text-xs">
                {t('dialogs.no_wallet_in_currency', {
                  currency: currency ?? '',
                })}
              </p>
            )}
          </div>
          <SalePreview
            failed={!sale && !preview.isFetching}
            money={money}
            sale={sale}
          />
          <div className="space-y-1">
            <Label htmlFor="sell-received">
              {t('dialogs.received_amount_label')}
            </Label>
            <Input
              id="sell-received"
              type="number"
              min={0}
              value={receivedAmount}
              onChange={(e) => setReceivedAmount(e.target.value)}
              placeholder={t('dialogs.received_amount_placeholder')}
            />
          </div>
          <div className="flex items-center gap-2">
            <Checkbox
              id="sell-accept-bank"
              checked={acceptBankFigure}
              onCheckedChange={(v) => setAcceptBankFigure(Boolean(v))}
            />
            <Label htmlFor="sell-accept-bank">
              <span className="text-xs">
                {t('dialogs.accept_bank_figure_label')}
              </span>
            </Label>
          </div>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
            >
              {t('actions.cancel')}
            </Button>
            <Button type="submit" disabled={submitting || !sale || !receivingWallet}>
              {t('actions.confirm_sale')}
            </Button>
          </DialogFooter>
        </form>
  );
}
