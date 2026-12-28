'use client';

import { Button } from '@tuturuuu/ui/button';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import {
  addAmounts,
  formatMoney,
  invoiceStatus,
  isZero,
  negate,
} from './amounts';
import type {
  ParentPortalInvoiceDetails,
  ParentPortalPreviewItem,
} from './api';
import { formatCenterDay, formatMonth } from './days';
import type { InvoiceState } from './item-previews';
import { LoadingRows } from './loading-rows';
import { Field, PreviewError, PreviewSection } from './preview-parts';

type Invoice = ParentPortalInvoiceDetails & {
  amount: string;
  paidAmount: string;
  currency: string;
};

/**
 * One invoice with the content and order the family reads in the app: the
 * copy they have while it is shared, or what sharing it now would send.
 */
export function InvoiceDetails({
  childName,
  item,
  selected,
  state,
}: {
  childName: string;
  item: ParentPortalPreviewItem;
  selected: boolean;
  state: InvoiceState;
}) {
  const t = useTranslations('parent-portal');
  if (state.status === 'loading') return <LoadingRows />;
  if (state.status === 'error') {
    return (
      <PreviewError onRetry={state.retry}>{t('invoice.failed')}</PreviewError>
    );
  }
  const { current, shared } = state.preview;
  const reads = item.release_state === 'published' && !selected;
  const details = reads ? shared : current;
  if (!details) {
    return (
      <p className="text-muted-foreground text-sm">{t('invoice.missing')}</p>
    );
  }
  return (
    <Details
      childName={childName}
      invoice={{
        ...details,
        amount: item.amount ?? '0',
        paidAmount: item.paid_amount ?? '0',
        currency: item.currency ?? '',
      }}
    />
  );
}

export function Details({
  childName,
  invoice,
}: {
  childName: string;
  invoice: Invoice;
}) {
  const t = useTranslations('parent-portal');
  const locale = useLocale();
  const [receipt, setReceipt] = useState(false);
  const { classes, description, lines, months } = invoice;
  const money = (value: string) => formatMoney(value, invoice.currency, locale);
  const status = invoiceStatus(invoice.amount, invoice.paidAmount);
  const hasReceipt = status === 'paid' && !isZero(invoice.paidAmount);
  const adjusted = !isZero(invoice.discount) || !isZero(invoice.rounding);
  return (
    <div className="space-y-4 border-l pl-3 text-sm">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
        <p className="font-medium tabular-nums">{money(invoice.amount)}</p>
        <p>{t(`invoice.status.${status}`)}</p>
      </div>
      {(description || classes.length > 0 || months.length > 0) && (
        <PreviewSection title={t('invoice.for')}>
          {description && (
            <p className="wrap-anywhere whitespace-pre-wrap">{description}</p>
          )}
          <dl>
            {classes.length > 0 && (
              <Field label={t('invoice.classes')} value={classes.join(', ')} />
            )}
            {months.length > 0 && (
              <Field
                label={t('invoice.months')}
                value={months
                  .map((month) => formatMonth(month, locale))
                  .join(', ')}
              />
            )}
          </dl>
        </PreviewSection>
      )}
      <PreviewSection title={t('invoice.items')}>
        {lines.length > 0 && (
          <ul className="space-y-1">
            {lines.map((line, index) => (
              <li
                className="flex justify-between gap-3"
                key={`${line.name}-${index}`}
              >
                <div className="min-w-0">
                  <p className="wrap-anywhere">
                    {line.name ?? t('invoice.unnamed_line')}
                  </p>
                  <p className="text-muted-foreground text-xs">
                    {[line.quantity, line.unit].filter(Boolean).join(' ')} ×{' '}
                    {money(line.price)}
                  </p>
                </div>
                <span className="shrink-0 tabular-nums">
                  {money(line.total)}
                </span>
              </li>
            ))}
          </ul>
        )}
        <dl className={lines.length > 0 ? 'border-t pt-1' : undefined}>
          {adjusted && lines.length > 0 && (
            <Field
              label={t('invoice.subtotal')}
              value={money(addAmounts(...lines.map(({ total }) => total)))}
            />
          )}
          {!isZero(invoice.discount) && (
            <Field
              label={t('invoice.discount')}
              value={money(negate(invoice.discount))}
            />
          )}
          {!isZero(invoice.rounding) && (
            <Field
              label={t('invoice.rounding')}
              value={money(invoice.rounding)}
            />
          )}
          <Field
            label={t('invoice.total')}
            strong
            value={money(invoice.amount)}
          />
          <Field label={t('invoice.paid')} value={money(invoice.paidAmount)} />
          {status !== 'paid' && (
            <Field
              label={t('invoice.remaining')}
              strong
              value={money(
                addAmounts(invoice.amount, negate(invoice.paidAmount))
              )}
            />
          )}
        </dl>
      </PreviewSection>
      <dl className="border-t pt-1">
        <Field
          label={t('invoice.issued')}
          value={formatCenterDay(invoice.issuedAt, locale)}
        />
        {invoice.paidAt && (
          <Field
            label={t('invoice.paid_on')}
            value={formatCenterDay(invoice.paidAt, locale)}
          />
        )}
        <Field label={t('invoice.reference')} value={invoice.reference} />
      </dl>
      {hasReceipt && (
        <div className="space-y-2">
          <Button
            aria-expanded={receipt}
            onClick={() => setReceipt(!receipt)}
            size="sm"
            variant="outline"
          >
            {t(receipt ? 'invoice.hide_receipt' : 'invoice.show_receipt')}
          </Button>
          {receipt && <Receipt childName={childName} invoice={invoice} />}
        </div>
      )}
    </div>
  );
}

/** The receipt line by line, as the app writes it for a parent to send on. */
function Receipt({
  childName,
  invoice,
}: {
  childName: string;
  invoice: Invoice;
}) {
  const t = useTranslations('parent-portal');
  const locale = useLocale();
  const { center, paidAt } = invoice;
  const money = (value: string) => formatMoney(value, invoice.currency, locale);
  const text = [
    t('receipt.title'),
    // The app signs for a center that has not set its name.
    center.name ?? 'EASY Learning Center',
    center.address,
    center.phone,
    '',
    `${t('receipt.student')}: ${childName}`,
    invoice.description,
    ...invoice.lines.map(
      (line) => `- ${line.name ?? t('kind.invoice')}: ${money(line.total)}`
    ),
    `${t('invoice.total')}: ${money(invoice.amount)}`,
    `${t('invoice.paid')}: ${money(invoice.paidAmount)}`,
    paidAt && `${t('invoice.paid_on')}: ${formatCenterDay(paidAt, locale)}`,
    `${t('invoice.reference')}: ${invoice.reference}`,
    '',
    t('receipt.note'),
  ]
    .filter((line) => line !== null)
    .join('\n');
  return (
    <p
      className="wrap-anywhere whitespace-pre-wrap rounded-md border p-3"
      data-testid="receipt"
    >
      {text}
    </p>
  );
}
