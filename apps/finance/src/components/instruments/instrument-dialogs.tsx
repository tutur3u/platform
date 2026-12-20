'use client';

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
import { useEffect, useRef, useState } from 'react';
import type {
  InstrumentLotRow,
  InstrumentProduct,
  InstrumentSeries,
  WalletOption,
} from './types';

interface AddLotDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  wsId: string;
  products: InstrumentProduct[];
  series: InstrumentSeries[];
  wallets: WalletOption[];
  canCreateConfidential: boolean;
  onCreated: () => Promise<void>;
}

function useReusableIdempotencyKey(active: boolean) {
  const ref = useRef<string | null>(null);
  useEffect(() => {
    if (!active) {
      ref.current = null;
    }
  }, [active]);
  return {
    getKey(): string {
      if (!ref.current) {
        ref.current = crypto.randomUUID();
      }
      return ref.current;
    },
    reset() {
      ref.current = null;
    },
  };
}

export function AddLotDialog({
  open,
  onOpenChange,
  wsId,
  products,
  series,
  wallets,
  canCreateConfidential,
  onCreated,
}: AddLotDialogProps) {
  const t = useTranslations('finance-instruments');
  const [productId, setProductId] = useState(products[0]?.id ?? '');
  const [quantity, setQuantity] = useState('1');
  const [purchaseDate, setPurchaseDate] = useState(
    new Date().toISOString().slice(0, 10)
  );
  const [seriesId, setSeriesId] = useState('');
  const [fundingWalletId, setFundingWalletId] = useState('');
  const [sellerName, setSellerName] = useState('');
  const [bankReference, setBankReference] = useState('');
  const [isConfidential, setIsConfidential] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const idempotency = useReusableIdempotencyKey(open);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      const matchedSeries = series.find((s) => s.id === seriesId);
      const payload = {
        product_id: productId || products[0]?.id,
        quantity: Number(quantity),
        purchase_date: purchaseDate,
        series_id: seriesId && seriesId !== 'none' ? seriesId : null,
        underlying_series: matchedSeries?.series_code ?? null,
        funding_wallet_id:
          fundingWalletId && fundingWalletId !== 'none'
            ? fundingWalletId
            : null,
        seller_name: sellerName.trim() || null,
        bank_reference: bankReference.trim() || null,
        is_confidential: isConfidential,
      };
      const id = idempotency.getKey();
      const res = await fetch(
        `/api/v1/workspaces/${wsId}/finance/instruments/lots`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ id, ...payload }),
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
        idempotency.reset();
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
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('dialogs.add_lot_title')}</DialogTitle>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="space-y-3">
          {error && (
            <Alert variant="destructive">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}
          <div className="space-y-1">
            <Label>{t('dialogs.product_label')}</Label>
            <Select
              value={productId || products[0]?.id || ''}
              onValueChange={setProductId}
            >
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
            <Select value={fundingWalletId} onValueChange={setFundingWalletId}>
              <SelectTrigger>
                <SelectValue
                  placeholder={t('dialogs.funding_wallet_placeholder')}
                />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="none">
                  {t('dialogs.funding_wallet_placeholder')}
                </SelectItem>
                {wallets.map((w) => (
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
                <Label htmlFor="lot-conf">
                  {t('dialogs.confidential_label')}
                </Label>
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
            <Button type="submit" disabled={submitting}>
              {t('actions.submit')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

interface SellLotDialogProps {
  lot: InstrumentLotRow | null;
  onOpenChange: (open: boolean) => void;
  wsId: string;
  wallets: WalletOption[];
  onSold: () => Promise<void>;
}

export function SellLotDialog({
  lot,
  onOpenChange,
  wsId,
  wallets,
  onSold,
}: SellLotDialogProps) {
  const t = useTranslations('finance-instruments');
  const [mode, setMode] = useState<'one' | 'all'>('all');
  const [disposalDate, setDisposalDate] = useState(
    new Date().toISOString().slice(0, 10)
  );
  const [counterparty, setCounterparty] = useState('');
  const [receivingWalletId, setReceivingWalletId] = useState(
    wallets[0]?.id ?? ''
  );
  const [receivedAmount, setReceivedAmount] = useState('');
  const [acceptBankFigure, setAcceptBankFigure] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const idempotency = useReusableIdempotencyKey(Boolean(lot));

  if (!lot) return null;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!lot) return;
    setSubmitting(true);
    setError(null);
    try {
      const qty = mode === 'one' ? 1 : lot.quantity;
      if (typeof qty !== 'number' || !Number.isInteger(qty) || qty < 1) {
        setError(t('errors.action_failed'));
        return;
      }
      const payload = {
        disposal_date: disposalDate,
        quantity: qty,
        counterparty_name: counterparty.trim(),
        receiving_wallet_id: receivingWalletId || wallets[0]?.id,
        received_amount: receivedAmount.trim()
          ? Math.round(Number(receivedAmount))
          : null,
        accept_bank_figure: acceptBankFigure,
      };
      const id = idempotency.getKey();
      const res = await fetch(
        `/api/v1/workspaces/${wsId}/finance/instruments/lots/${lot.id}/dispose`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ id, ...payload }),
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
        idempotency.reset();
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
    <Dialog open={Boolean(lot)} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('dialogs.sell_title')}</DialogTitle>
        </DialogHeader>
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
              value={receivingWalletId}
              onValueChange={setReceivingWalletId}
            >
              <SelectTrigger>
                <SelectValue
                  placeholder={t('dialogs.receiving_wallet_placeholder')}
                />
              </SelectTrigger>
              <SelectContent>
                {wallets.map((w) => (
                  <SelectItem key={w.id} value={w.id}>
                    {w.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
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
            <Button type="submit" disabled={submitting}>
              {t('actions.confirm_sale')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

interface RecordCouponDialogProps {
  lot: InstrumentLotRow | null;
  onOpenChange: (open: boolean) => void;
  wsId: string;
  wallets: WalletOption[];
  onRecorded: () => Promise<void>;
}

export function RecordCouponDialog({
  lot,
  onOpenChange,
  wsId,
  wallets,
  onRecorded,
}: RecordCouponDialogProps) {
  const t = useTranslations('finance-instruments');
  const [payDate, setPayDate] = useState(new Date().toISOString().slice(0, 10));
  const [amountPerCert, setAmountPerCert] = useState('');
  const [receivingWalletId, setReceivingWalletId] = useState('');
  const [receiptDesc, setReceiptDesc] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const idempotency = useReusableIdempotencyKey(Boolean(lot));

  if (!lot) return null;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!lot) return;
    setSubmitting(true);
    setError(null);
    try {
      const payload = {
        pay_date: payDate,
        amount_per_certificate: Math.round(Number(amountPerCert)),
        receiving_wallet_id:
          receivingWalletId && receivingWalletId !== 'none'
            ? receivingWalletId
            : null,
        source: receiptDesc.trim() ? 'receipt' : 'manual',
        status: 'received',
        receipt_description: receiptDesc.trim() || null,
      };
      const id = idempotency.getKey();
      const res = await fetch(
        `/api/v1/workspaces/${wsId}/finance/instruments/lots/${lot.id}/coupons`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ id, ...payload }),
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
        idempotency.reset();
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
    <Dialog open={Boolean(lot)} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('dialogs.record_coupon_title')}</DialogTitle>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="space-y-3">
          {error && (
            <Alert variant="destructive">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <Label htmlFor="cp-date">
                {t('dialogs.coupon_pay_date_label')}
              </Label>
              <Input
                id="cp-date"
                type="date"
                value={payDate}
                onChange={(e) => setPayDate(e.target.value)}
                placeholder={t('dialogs.coupon_pay_date_placeholder')}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="cp-amt">
                {t('dialogs.coupon_per_cert_label')}
              </Label>
              <Input
                id="cp-amt"
                type="number"
                min={0}
                value={amountPerCert}
                onChange={(e) => setAmountPerCert(e.target.value)}
                placeholder={t('dialogs.coupon_per_cert_placeholder')}
              />
            </div>
          </div>
          <div className="space-y-1">
            <Label>{t('dialogs.receiving_wallet_label')}</Label>
            <Select
              value={receivingWalletId}
              onValueChange={setReceivingWalletId}
            >
              <SelectTrigger>
                <SelectValue
                  placeholder={t('dialogs.receiving_wallet_placeholder')}
                />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="none">
                  {t('dialogs.receiving_wallet_placeholder')}
                </SelectItem>
                {wallets.map((w) => (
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
            <Button type="submit" disabled={submitting}>
              {t('actions.submit')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
