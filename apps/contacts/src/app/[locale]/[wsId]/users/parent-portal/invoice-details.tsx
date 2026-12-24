'use client';

import { useQuery } from '@tanstack/react-query';
import { Button } from '@tuturuuu/ui/button';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { groupDigits } from './amounts';
import {
  type ParentPortalInvoiceDetails,
  type ParentPortalPreviewItem,
  previewParentPortalInvoice,
} from './api';
import { LoadingRows } from './loading-rows';

/** Opens what the family reads when they tap one invoice. */
export function InvoiceDetails({
  item,
  verificationId,
  wsId,
}: {
  item: ParentPortalPreviewItem;
  verificationId: string;
  wsId: string;
}) {
  const t = useTranslations('parent-portal');
  const [open, setOpen] = useState(false);
  const details = useQuery({
    enabled: open,
    // Under the 'preview' key, so every refresh of the list drops it too.
    queryKey: [
      'parent-portal',
      wsId,
      'preview',
      verificationId,
      'invoice',
      item.source_id,
      item.digest,
    ],
    queryFn: () =>
      previewParentPortalInvoice(wsId, verificationId, item.source_id),
    retry: false,
  });
  return (
    <div className="mt-2 space-y-2">
      <Button
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        size="sm"
        variant="outline"
      >
        {t(open ? 'invoice.hide' : 'invoice.show')}
      </Button>
      {open &&
        (details.data ? (
          <Details currency={item.currency ?? ''} details={details.data} />
        ) : details.isError && !details.isFetching ? (
          <div className="flex flex-wrap items-center gap-2" role="alert">
            <p className="text-destructive text-xs">{t('invoice.failed')}</p>
            <Button
              onClick={() => void details.refetch()}
              size="sm"
              variant="outline"
            >
              {t('records.retry')}
            </Button>
          </div>
        ) : (
          <LoadingRows />
        ))}
    </div>
  );
}

function Details({
  currency,
  details,
}: {
  currency: string;
  details: ParentPortalInvoiceDetails;
}) {
  const t = useTranslations('parent-portal');
  const locale = useLocale();
  // Days and months are the centre's, whatever the viewer's zone.
  const day = new Intl.DateTimeFormat(locale, {
    dateStyle: 'medium',
    timeZone: 'Asia/Ho_Chi_Minh',
  });
  const month = new Intl.DateTimeFormat(locale, {
    month: 'numeric',
    timeZone: 'UTC',
    year: 'numeric',
  });
  const money = (value: string) =>
    `${groupDigits(value, locale)} ${currency}`.trim();
  const { center, classes, lines, months } = details;
  const facts = [
    { key: 'classes', value: classes.join(', ') },
    {
      key: 'months',
      value: months
        .map((value) => month.format(new Date(`${value}T00:00:00Z`)))
        .join(', '),
    },
    { key: 'issued', value: day.format(new Date(details.issuedAt)) },
    {
      key: 'paid_on',
      value: details.paidAt ? day.format(new Date(details.paidAt)) : '',
    },
    {
      key: 'discount',
      value: Number(details.discount) ? money(details.discount) : '',
    },
    {
      key: 'rounding',
      value: Number(details.rounding) ? money(details.rounding) : '',
    },
    {
      key: 'center',
      value: [center.name, center.address, center.phone]
        .filter(Boolean)
        .join(' · '),
    },
  ] as const;

  return (
    <div className="space-y-3 border-l pl-3 text-sm">
      {details.description && (
        <p className="whitespace-pre-wrap wrap-anywhere">
          {details.description}
        </p>
      )}
      {lines.length > 0 && (
        <ul className="space-y-1">
          {lines.map((line, index) => (
            <li className="flex gap-3" key={`${line.name}-${index}`}>
              <div className="min-w-0 flex-1">
                <p className="wrap-anywhere">
                  {line.name ?? t('invoice.unnamed_line')}
                </p>
                <p className="text-muted-foreground text-xs">
                  {[line.quantity, line.unit].filter(Boolean).join(' ')} ×{' '}
                  {money(line.price)}
                </p>
              </div>
              <span className="shrink-0 tabular-nums">{money(line.total)}</span>
            </li>
          ))}
        </ul>
      )}
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-xs">
        {facts
          .filter(({ value }) => value !== '')
          .map(({ key, value }) => (
            <div className="contents" key={key}>
              <dt className="text-muted-foreground">{t(`invoice.${key}`)}</dt>
              <dd className="wrap-anywhere">{value}</dd>
            </div>
          ))}
      </dl>
      {details.paidAt && (
        <p className="text-muted-foreground text-xs">{t('invoice.receipt')}</p>
      )}
    </div>
  );
}
