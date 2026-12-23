'use client';

import { useQuery } from '@tanstack/react-query';
import { todayIn } from '@tuturuuu/finance-core/instruments';
import { Button } from '@tuturuuu/ui/button';
import { Checkbox } from '@tuturuuu/ui/checkbox';
import { DialogFooter } from '@tuturuuu/ui/dialog';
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
import { AmountInput } from './amount-input';
import { readAmount } from './amount-text';
import { FormError } from './form-error';
import { InstrumentDialog } from './instrument-dialog';
import { formatInstrumentMoney } from './format';
import { fetchSalePreview, SalePreview } from './sale-preview';
import type {
  InstrumentLotRow,
  InstrumentProduct,
  WalletOption,
} from './types';
import { useEntryForm } from './use-entry-form';
import { walletsInCurrency } from './wallet-options';
import { CentsNotice, hasCents } from './whole-amounts';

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
    <InstrumentDialog
      open
      onOpenChange={form.onOpenChange}
      title={t('dialogs.sell_title')}
    >
      {/* Keyed by lot, so nothing typed for one lot reaches another. */}
      <SellLotForm key={lot.id} lot={lot} {...form} />
    </InstrumentDialog>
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
  const { error, save, setError, submitting } = useEntryForm({
    onClose: () => onOpenChange(false),
    onSaved: onSold,
    path: `lots/${lot.id}/dispose`,
    wsId,
  });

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

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!sale || !receivingWallet || hasCents(currency)) return;
    const received = readAmount(receivedAmount, locale);
    if (received.problem) {
      setError(t(`amounts.${received.problem}`));
      return;
    }
    void save({
      disposal_date: disposalDate,
      quantity,
      counterparty_name: counterparty.trim(),
      receiving_wallet_id: receivingWallet.id,
      received_amount: received.amount,
      accept_bank_figure: acceptBankFigure,
    });
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-3">
      <CentsNotice currency={currency} />
      <div className="space-y-1">
        <Label htmlFor="sell-count">{t('dialogs.sell_mode_label')}</Label>
        <Select
          value={mode}
          onValueChange={(v) => setMode(v === 'one' ? 'one' : 'all')}
        >
          <SelectTrigger id="sell-count">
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
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1">
          <Label htmlFor="sell-date">{t('dialogs.disposal_date_label')}</Label>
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
        <Label htmlFor="sell-wallet">
          {t('dialogs.receiving_wallet_label')}
        </Label>
        <Select
          value={receivingWallet?.id ?? ''}
          onValueChange={setReceivingWalletId}
        >
          <SelectTrigger
            id="sell-wallet"
            aria-describedby={receivingWallet ? undefined : 'sell-no-wallet'}
          >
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
          <p id="sell-no-wallet" className="text-destructive text-xs">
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
        <AmountInput
          id="sell-received"
          currency={currency ?? 'VND'}
          emptyNote={t('dialogs.received_amount_empty')}
          value={receivedAmount}
          onChange={setReceivedAmount}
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
      <FormError message={error} />
      <DialogFooter>
        <Button
          type="button"
          variant="outline"
          onClick={() => onOpenChange(false)}
        >
          {t('actions.cancel')}
        </Button>
        <Button
          type="submit"
          disabled={
            submitting || !sale || !receivingWallet || hasCents(currency)
          }
        >
          {t('actions.confirm_sale')}
        </Button>
      </DialogFooter>
    </form>
  );
}
