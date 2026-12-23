'use client';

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
import { instrumentsUrl } from './api';
import { PricePaidField, TierField } from './lot-price-fields';
import { pricePerCertificate, rateTableOn, suggestedTier } from './lot-terms';
import type {
  InstrumentProduct,
  InstrumentRateTable,
  InstrumentSeries,
  WalletOption,
} from './types';
import { walletsInCurrency } from './wallet-options';
import {
  CentsNotice,
  hasCents,
  parseWholeAmount,
  useCentsRefusal,
} from './whole-amounts';

interface AddLotDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  wsId: string;
  products: InstrumentProduct[];
  /** Opens the product form. Set once it is known that there is no product. */
  onAddProduct?: () => void;
  series: InstrumentSeries[];
  rateTables: InstrumentRateTable[];
  wallets: WalletOption[];
  canCreateConfidential: boolean;
  onCreated: () => Promise<void>;
}

export function AddLotDialog({ open, ...form }: AddLotDialogProps) {
  const t = useTranslations('finance-instruments');
  return (
    <Dialog open={open} onOpenChange={form.onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('dialogs.add_lot_title')}</DialogTitle>
        </DialogHeader>
        {/* Unmounts with the dialog, so every opening starts blank. */}
        <AddLotForm {...form} />
      </DialogContent>
    </Dialog>
  );
}

function AddLotForm({
  onOpenChange,
  wsId,
  products,
  onAddProduct,
  series,
  rateTables,
  wallets,
  canCreateConfidential,
  onCreated,
}: Omit<AddLotDialogProps, 'open'>) {
  const t = useTranslations('finance-instruments');
  const centsRefusal = useCentsRefusal();
  const [productId, setProductId] = useState(products[0]?.id ?? '');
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
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // One id for as long as this form is open, so sending it again after a
  // dropped reply cannot record a second entry.
  const [requestId] = useState(() => crypto.randomUUID());

  const product = products.find((p) => p.id === productId) ?? products[0];
  const payingWallets = walletsInCurrency(wallets, product?.currency);
  const fundingWallet = payingWallets.find((w) => w.id === fundingWalletId);

  const quantityNumber = Number(quantity);
  const paidTotal = parseWholeAmount(pricePaid);
  const table = rateTableOn(rateTables, product?.id, purchaseDate);
  const suggested =
    suggestedTier(
      table?.tiers ?? [],
      paidTotal ?? (product?.face_value ?? 0) * quantityNumber
    )?.tier_index ?? null;
  const asksTier =
    table !== null && !table.is_redacted && table.tiers.length > 1;
  // A choice belongs to the table it was made on.
  const tierIndex =
    asksTier && tierChoice?.tableId === table.id ? tierChoice.tierIndex : null;

  function missingInput(): string | null {
    if (pricePaid.trim() !== '') {
      if (paidTotal === null) return t('errors.whole_amount');
      if (pricePerCertificate(paidTotal, quantityNumber) === null) {
        return t('errors.price_paid_uneven');
      }
    }
    return asksTier && tierIndex === null ? t('errors.tier_required') : null;
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!product || hasCents(product.currency)) return;
    const missing = missingInput();
    if (missing) {
      setError(missing);
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const matchedSeries = series.find((s) => s.id === seriesId);
      const payload = {
        product_id: product.id,
        quantity: quantityNumber,
        ...(paidTotal === null ? {} : { price_paid: paidTotal }),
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
      };
      const res = await fetch(instrumentsUrl(wsId, 'lots'), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ id: requestId, ...payload }),
      });
      if (!res.ok) {
        const body = await res.json();
        setError(
          res.status === 409
            ? (body?.message ?? t('errors.idempotency_conflict'))
            : (centsRefusal(body) ??
                (body?.code === 'tier_required' ||
                body?.code === 'price_paid_uneven'
                  ? t(`errors.${body.code}`)
                  : body?.message) ??
                t('errors.action_failed'))
        );
      } else {
        onOpenChange(false);
        await onCreated();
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
      {onAddProduct && (
        <Alert>
          <AlertDescription>
            <div className="space-y-2">
              <p>{t('dialogs.no_product')}</p>
              <Button type="button" size="sm" onClick={onAddProduct}>
                {t('actions.add_product')}
              </Button>
            </div>
          </AlertDescription>
        </Alert>
      )}
      <div className="space-y-1">
        <Label>{t('dialogs.product_label')}</Label>
        <Select value={product?.id ?? ''} onValueChange={setProductId}>
          <SelectTrigger>
            <SelectValue placeholder={t('dialogs.product_placeholder')} />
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
      <div className="grid grid-cols-2 gap-3">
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
      <PricePaidField
        product={product}
        quantity={quantityNumber}
        value={pricePaid}
        onChange={setPricePaid}
      />
      {asksTier && product && (
        <TierField
          currency={product.currency}
          suggested={suggested}
          table={table}
          value={tierIndex}
          onChange={(next) =>
            setTierChoice({ tableId: table.id, tierIndex: next })
          }
        />
      )}
      <div className="space-y-1">
        <Label>{t('dialogs.series_label')}</Label>
        <Select value={seriesId} onValueChange={setSeriesId}>
          <SelectTrigger>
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
        <Label>{t('dialogs.funding_wallet_label')}</Label>
        <Select
          value={fundingWallet?.id ?? ''}
          onValueChange={setFundingWalletId}
        >
          <SelectTrigger>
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
      <div className="grid grid-cols-2 gap-3">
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
