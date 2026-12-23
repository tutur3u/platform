'use client';

import { todayIn } from '@tuturuuu/finance-core/instruments';
import { Alert, AlertDescription } from '@tuturuuu/ui/alert';
import { Button } from '@tuturuuu/ui/button';
import { Checkbox } from '@tuturuuu/ui/checkbox';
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
import { readAmount } from './amount-text';
import { FormError } from './form-error';
import { formatDay } from './format';
import { InstrumentDialog } from './instrument-dialog';
import { PricePaidField, TierField } from './lot-price-fields';
import { pricePerCertificate, rateTableOn } from './lot-terms';
import type {
  InstrumentProduct,
  InstrumentRateTable,
  InstrumentSeries,
  WalletOption,
} from './types';
import { useEntryForm } from './use-entry-form';
import { walletsInCurrency } from './wallet-options';
import { CentsNotice, hasCents } from './whole-amounts';

interface AddLotDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  wsId: string;
  products: InstrumentProduct[];
  /** Opens the product form. Set once it is known that there is no product. */
  series: InstrumentSeries[];
  rateTables: InstrumentRateTable[];
  wallets: WalletOption[];
  /** Opens the form for the first rates of a product. */
  onAddRates?: (productId: string) => void;
  /** The product to begin with. */
  startWith?: string | null;
  canCreateConfidential: boolean;
  onCreated: () => Promise<void>;
}

export function AddLotDialog({ open, ...form }: AddLotDialogProps) {
  const t = useTranslations('finance-instruments');
  return (
    <InstrumentDialog
      open={open}
      onOpenChange={form.onOpenChange}
      title={t('dialogs.add_lot_title')}
    >
      {/* Unmounts with the dialog, so every opening starts blank. */}
      <AddLotForm {...form} />
    </InstrumentDialog>
  );
}

function AddLotForm({
  onOpenChange,
  wsId,
  products,
  series,
  rateTables,
  wallets,
  canCreateConfidential,
  onAddRates,
  onCreated,
  startWith,
}: Omit<AddLotDialogProps, 'open'>) {
  const t = useTranslations('finance-instruments');
  const locale = useLocale();
  const [productId, setProductId] = useState(
    startWith ?? products[0]?.id ?? ''
  );
  const [quantity, setQuantity] = useState('1');
  const [pricePaid, setPricePaid] = useState('');
  const [tierChoice, setTierChoice] = useState<{
    tableId: string;
    tierIndex: number;
  } | null>(null);
  const [purchaseDate, setPurchaseDate] = useState(() => todayIn());
  const [seriesId, setSeriesId] = useState('');
  const [fundingWalletId, setFundingWalletId] = useState('');
  const [sellerName, setSellerName] = useState('');
  const [bankReference, setBankReference] = useState('');
  const [isConfidential, setIsConfidential] = useState(false);
  const { error, save, setError, submitting } = useEntryForm({
    onClose: () => onOpenChange(false),
    onSaved: onCreated,
    path: 'lots',
    wsId,
  });

  const product = products.find((p) => p.id === productId) ?? products[0];
  const payingWallets = walletsInCurrency(wallets, product?.currency);
  const fundingWallet = payingWallets.find((w) => w.id === fundingWalletId);

  const quantityNumber = Number(quantity);
  const paid = readAmount(pricePaid, locale);
  const table = rateTableOn(rateTables, product?.id, purchaseDate);
  const asksTier =
    table !== null && !table.is_redacted && table.tiers.length > 1;
  // A choice belongs to the table it was made on.
  const tierIndex =
    asksTier && tierChoice?.tableId === table.id ? tierChoice.tierIndex : null;

  // The server refuses a certificate without rates for its purchase date.
  const hasRates = rateTables.some((item) => item.product_id === product?.id);
  const noRates = hasRates
    ? t('dialogs.no_rates_on', { date: formatDay(purchaseDate, locale) })
    : t('dialogs.no_rates');

  function missingInput(): string | null {
    if (paid.problem) return t(`amounts.${paid.problem}`);
    if (
      paid.amount !== null &&
      pricePerCertificate(paid.amount, quantityNumber) === null
    ) {
      return t('errors.price_paid_uneven');
    }
    if (!table) return noRates;
    return asksTier && tierIndex === null ? t('errors.tier_required') : null;
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!product || hasCents(product.currency)) return;
    const missing = missingInput();
    if (missing) {
      setError(missing);
      return;
    }
    const matchedSeries = series.find((s) => s.id === seriesId);
    void save({
      product_id: product.id,
      quantity: quantityNumber,
      ...(paid.amount === null ? {} : { price_paid: paid.amount }),
      ...(tierIndex === null || !table
        ? {}
        : { rate_table_id: table.id, tier_index: tierIndex }),
      purchase_date: purchaseDate,
      series_id: seriesId && seriesId !== 'none' ? seriesId : null,
      underlying_series: matchedSeries?.series_code ?? null,
      funding_wallet_id: fundingWallet?.id ?? null,
      seller_name: sellerName.trim() || null,
      bank_reference: bankReference.trim() || null,
      is_confidential: isConfidential,
    });
  }

  return (
    <form onSubmit={handleSubmit} className="min-w-0 space-y-3">
      <div className="space-y-1">
        <Label htmlFor="lot-product">{t('dialogs.product_label')}</Label>
        <Select value={product?.id ?? ''} onValueChange={setProductId}>
          <SelectTrigger id="lot-product" className="[&>span]:min-w-0">
            <SelectValue placeholder={t('dialogs.product_placeholder')}>
              {product && (
                <span className="block truncate">
                  {product.issuer_name} · {product.product_name}
                </span>
              )}
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            {products.map((p) => (
              <SelectItem key={p.id} value={p.id}>
                {p.issuer_name} · {p.product_name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <CentsNotice currency={product?.currency} />
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1">
          <Label htmlFor="lot-qty">{t('dialogs.quantity_label')}</Label>
          <Input
            id="lot-qty"
            type="number"
            min={1}
            max={100000}
            value={quantity}
            onChange={(e) => setQuantity(e.target.value)}
            placeholder={t('dialogs.quantity_placeholder')}
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor="lot-buy-date">
            {t('dialogs.purchase_date_label')}
          </Label>
          <Input
            id="lot-buy-date"
            type="date"
            value={purchaseDate}
            onChange={(e) => setPurchaseDate(e.target.value)}
            placeholder={t('dialogs.purchase_date_placeholder')}
          />
        </div>
      </div>
      {product && purchaseDate && !table && (
        <Alert role="status">
          <AlertDescription>
            <div className="space-y-2">
              <p>{noRates}</p>
              {!hasRates && onAddRates && (
                <Button
                  type="button"
                  size="sm"
                  onClick={() => onAddRates(product.id)}
                >
                  {t('actions.add_rates')}
                </Button>
              )}
            </div>
          </AlertDescription>
        </Alert>
      )}
      <PricePaidField
        product={product}
        quantity={quantityNumber}
        value={pricePaid}
        onChange={setPricePaid}
      />
      {asksTier && (
        <TierField
          table={table}
          value={tierIndex}
          onChange={(next) =>
            setTierChoice({ tableId: table.id, tierIndex: next })
          }
        />
      )}
      <div className="space-y-1">
        <Label htmlFor="lot-series">{t('dialogs.series_label')}</Label>
        <Select value={seriesId} onValueChange={setSeriesId}>
          <SelectTrigger id="lot-series">
            <SelectValue placeholder={t('dialogs.series_placeholder')} />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="none">
              {t('dialogs.series_placeholder')}
            </SelectItem>
            {series.map((s) => (
              <SelectItem key={s.id} value={s.id}>
                {s.series_code}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="space-y-1">
        <Label htmlFor="lot-wallet">{t('dialogs.funding_wallet_label')}</Label>
        <Select
          value={fundingWallet?.id ?? ''}
          onValueChange={setFundingWalletId}
        >
          <SelectTrigger id="lot-wallet">
            <SelectValue
              placeholder={t('dialogs.funding_wallet_placeholder')}
            />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="none">
              {t('dialogs.funding_wallet_placeholder')}
            </SelectItem>
            {payingWallets.map((w) => (
              <SelectItem key={w.id} value={w.id}>
                {w.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1">
          <Label htmlFor="lot-seller">{t('dialogs.seller_label')}</Label>
          <Input
            id="lot-seller"
            value={sellerName}
            onChange={(e) => setSellerName(e.target.value)}
            placeholder={t('dialogs.seller_placeholder')}
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor="lot-ref">{t('dialogs.reference_label')}</Label>
          <Input
            id="lot-ref"
            value={bankReference}
            onChange={(e) => setBankReference(e.target.value)}
            placeholder={t('dialogs.reference_placeholder')}
          />
        </div>
      </div>
      {canCreateConfidential && (
        <div className="space-y-2 rounded-lg border p-3">
          <div className="flex items-center gap-2">
            <Checkbox
              id="lot-conf"
              checked={isConfidential}
              onCheckedChange={(v) => setIsConfidential(Boolean(v))}
            />
            <Label htmlFor="lot-conf">{t('dialogs.confidential_label')}</Label>
          </div>
          {isConfidential && (
            <p className="text-muted-foreground text-xs">
              {t('holdings.wallet_balance_notice')}
            </p>
          )}
        </div>
      )}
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
          disabled={submitting || !product || hasCents(product.currency)}
        >
          {t('actions.submit')}
        </Button>
      </DialogFooter>
    </form>
  );
}
