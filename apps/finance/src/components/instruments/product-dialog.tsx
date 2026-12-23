'use client';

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
import { readAmount, tidyAmount } from './amount-text';
import { instrumentsUrl } from './api';
import { FormError } from './form-error';
import { InstrumentDialog } from './instrument-dialog';
import { formatInstrumentMoney } from './format';
import type { InstrumentProduct, WalletOption } from './types';
import { walletsInCurrency } from './wallet-options';
import { CentsNotice, hasCents, useCentsRefusal } from './whole-amounts';

const NEW_PRODUCT = 'new';

interface ProductDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  wsId: string;
  /** The workspace currency, which a new product takes. */
  currency: string;
  products: InstrumentProduct[];
  wallets: WalletOption[];
  /** After a new product was saved and the list was read again. */
  onCreated?: (productId: string) => void;
  onSaved: () => Promise<void>;
}

export function ProductDialog({ open, ...props }: ProductDialogProps) {
  const t = useTranslations('finance-instruments');
  return (
    <InstrumentDialog
      open={open}
      onOpenChange={props.onOpenChange}
      title={t('products.title')}
      description={
        props.products.length === 0 ? t('products.first_step') : undefined
      }
    >
      {/* Unmounts with the dialog, so every opening starts blank. */}
      <ProductPicker {...props} />
    </InstrumentDialog>
  );
}

function ProductPicker(props: Omit<ProductDialogProps, 'open'>) {
  const t = useTranslations('finance-instruments');
  const [productId, setProductId] = useState(NEW_PRODUCT);
  const product = props.products.find((p) => p.id === productId);
  return (
    <div className="space-y-3">
      {props.products.length > 0 && (
        <div className="space-y-1">
          <Label htmlFor="pr-choice">{t('products.choose_label')}</Label>
          <Select value={productId} onValueChange={setProductId}>
            <SelectTrigger id="pr-choice">
              <SelectValue placeholder={t('products.choose_placeholder')} />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NEW_PRODUCT}>{t('products.new')}</SelectItem>
              {props.products.map((p) => (
                <SelectItem key={p.id} value={p.id}>
                  {p.issuer_name} · {p.product_name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}
      {/* Keyed by product, so nothing typed for one reaches another. */}
      <ProductForm key={productId} {...props} product={product} />
    </div>
  );
}

function ProductForm({
  onOpenChange,
  wsId,
  currency,
  product,
  wallets,
  onCreated,
  onSaved,
}: Omit<ProductDialogProps, 'open'> & { product?: InstrumentProduct }) {
  const t = useTranslations('finance-instruments');
  const centsRefusal = useCentsRefusal();
  const locale = useLocale();
  const [issuerName, setIssuerName] = useState(product?.issuer_name ?? '');
  const [productName, setProductName] = useState(product?.product_name ?? '');
  const [walletId, setWalletId] = useState('');
  const [faceValue, setFaceValue] = useState(
    currency === 'VND' ? tidyAmount('100000000', locale) : ''
  );
  const [termMonths, setTermMonths] = useState('36');
  const [couponMonths, setCouponMonths] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const holdingWallets = walletsInCurrency(wallets, currency).filter(
    (wallet) => wallet.type === 'STANDARD'
  );

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (submitting || (!product && !walletId)) return;
    const face = readAmount(faceValue, locale);
    if (!product && face.amount === null) {
      setError(t(`amounts.${face.problem ?? 'not_positive'}`));
      return;
    }
    setSubmitting(true);
    setError(null);
    const names = {
      issuer_name: issuerName.trim(),
      product_name: productName.trim(),
    };
    try {
      const res = await fetch(instrumentsUrl(wsId, 'products'), {
        method: product ? 'PATCH' : 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(
          product
            ? { id: product.id, ...names }
            : {
                ...names,
                holding_wallet_id: walletId,
                currency,
                face_value: face.amount,
                underlying_term_months: Number(termMonths),
                coupon_interval_months: couponMonths
                  ? Number(couponMonths)
                  : null,
              }
        ),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        // A gateway gave up on the request, not the API refusing it.
        if (!body && res.status >= 500) throw new Error('No reply');
        setError(
          centsRefusal(body) ?? body?.message ?? t('errors.action_failed')
        );
        return;
      }
      const saved = await res.json().catch(() => null);
      onOpenChange(false);
      await onSaved();
      if (!product && saved?.id) onCreated?.(saved.id);
    } catch {
      // The product may have been saved. The fresh list shows whether it was.
      setError(t('products.reply_lost'));
      await onSaved();
    } finally {
      setSubmitting(false);
    }
  }

  if (!product && hasCents(currency)) {
    return (
      <div className="space-y-3">
        <CentsNotice currency={currency} />
        <p className="text-muted-foreground text-xs">
          {t('products.currency_notice', { currency })}
        </p>
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-3">
      <div className="grid grid-cols-2 gap-3">
        <div className="space-y-1">
          <Label htmlFor="pr-issuer">{t('products.issuer_label')}</Label>
          <Input
            id="pr-issuer"
            required
            maxLength={200}
            value={issuerName}
            onChange={(e) => setIssuerName(e.target.value)}
            placeholder={t('products.issuer_placeholder')}
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor="pr-name">{t('products.name_label')}</Label>
          <Input
            id="pr-name"
            required
            maxLength={200}
            value={productName}
            onChange={(e) => setProductName(e.target.value)}
            placeholder={t('products.name_placeholder')}
          />
        </div>
      </div>
      {product ? (
        <p className="text-muted-foreground text-xs">
          {t('products.fixed_notice', {
            faceValue: formatInstrumentMoney(
              product.face_value,
              locale,
              product.currency,
              false
            ),
          })}
        </p>
      ) : (
        <>
          <div className="space-y-1">
            <Label htmlFor="pr-wallet">{t('products.wallet_label')}</Label>
            <Select value={walletId} onValueChange={setWalletId}>
              <SelectTrigger id="pr-wallet">
                <SelectValue placeholder={t('products.wallet_placeholder')} />
              </SelectTrigger>
              <SelectContent>
                {holdingWallets.map((wallet) => (
                  <SelectItem key={wallet.id} value={wallet.id}>
                    {wallet.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {holdingWallets.length === 0 && (
              <p className="text-destructive text-xs">
                {t('products.no_wallet', { currency })}
              </p>
            )}
            <p className="text-muted-foreground text-xs">
              {t('products.wallet_notice')}
            </p>
          </div>
          <div className="space-y-1">
            <Label htmlFor="pr-face">
              {t('products.face_value_label', { currency })}
            </Label>
            <AmountInput
              id="pr-face"
              currency={currency}
              required
              value={faceValue}
              onChange={setFaceValue}
              placeholder={t('products.face_value_placeholder')}
            />
            <p className="text-muted-foreground text-xs">
              {t('products.currency_notice', { currency })}
            </p>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <Label htmlFor="pr-term">{t('products.term_label')}</Label>
              <Input
                id="pr-term"
                type="number"
                min={1}
                max={600}
                step={1}
                required
                value={termMonths}
                onChange={(e) => setTermMonths(e.target.value)}
                placeholder={t('products.term_placeholder')}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="pr-coupon">{t('products.coupon_label')}</Label>
              <Input
                id="pr-coupon"
                type="number"
                min={1}
                max={120}
                step={1}
                value={couponMonths}
                onChange={(e) => setCouponMonths(e.target.value)}
                placeholder={t('products.coupon_placeholder')}
              />
            </div>
          </div>
        </>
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
        <Button type="submit" disabled={submitting || (!product && !walletId)}>
          {t('actions.submit')}
        </Button>
      </DialogFooter>
    </form>
  );
}
