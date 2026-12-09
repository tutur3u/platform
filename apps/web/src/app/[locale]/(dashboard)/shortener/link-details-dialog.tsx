'use client';

import type { ShortenerLink } from '@tuturuuu/internal-api/shortener-manager';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@tuturuuu/ui/dialog';
import { Skeleton } from '@tuturuuu/ui/skeleton';
import { useFormatter, useTranslations } from 'next-intl';
import { QRCodeSVG } from 'qrcode.react';
import type { ReactNode } from 'react';
import { shortLinkUrl, useShortenerLinkStats } from './use-shortener-links';

export function LinkDetailsDialog({
  link,
  open,
  onOpenChange,
}: {
  link: ShortenerLink;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useTranslations('shortener-manager');
  const format = useFormatter();
  const url = shortLinkUrl(link.slug);
  const stats = useShortenerLinkStats(link.slug, open);
  const date = (value: string | null) =>
    value
      ? format.dateTime(new Date(value), {
          dateStyle: 'medium',
          timeStyle: 'short',
        })
      : t('never');

  const value = (render: () => ReactNode) => {
    switch (stats.status) {
      case 'pending':
        return <Skeleton className="h-5 w-24" />;
      case 'error':
        return (
          <span className="text-muted-foreground">
            {t('stats_unavailable')}
          </span>
        );
      case 'success':
        return render();
      default: {
        const exhaustive: never = stats;
        return exhaustive;
      }
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="break-all">{url}</DialogTitle>
          <DialogDescription className="break-all">
            {link.link}
          </DialogDescription>
        </DialogHeader>
        <div className="flex justify-center">
          {/* The SVG paints its own light background so it scans in both themes. */}
          <QRCodeSVG
            value={url}
            size={176}
            marginSize={2}
            role="img"
            aria-label={t('qr_label', { url })}
          />
        </div>
        <dl
          className="divide-y divide-border rounded-lg border text-sm"
          aria-busy={stats.status === 'pending'}
        >
          <Row label={t('stats.total_clicks')}>
            {value(() => format.number(stats.data?.total_clicks ?? 0))}
          </Row>
          <Row label={t('stats.first_click')}>
            {value(() => date(stats.data?.first_click_at ?? null))}
          </Row>
          <Row label={t('stats.last_click')}>
            {value(() => date(stats.data?.last_click_at ?? null))}
          </Row>
          <Row label={t('stats.created')}>{date(link.created_at)}</Row>
          <Row label={t('stats.expires')}>{date(link.expires_at)}</Row>
        </dl>
      </DialogContent>
    </Dialog>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-4 px-4 py-3">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="text-right font-medium tabular-nums">{children}</dd>
    </div>
  );
}
