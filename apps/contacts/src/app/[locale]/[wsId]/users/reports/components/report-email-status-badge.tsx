'use client';

import { AlertTriangle, Clock, Mail, MailCheck, MailX } from '@tuturuuu/icons';
import { Badge } from '@tuturuuu/ui/badge';
import { useFormatter, useTranslations } from 'next-intl';
import { useSyncExternalStore } from 'react';
import {
  getReportEmailStatus,
  type ReportEmailDelivery,
} from './report-email-status';

const APPEARANCE = {
  sent: { icon: MailCheck, variant: 'success' },
  sending: { icon: Clock, variant: 'secondary' },
  unconfirmed: { icon: AlertTriangle, variant: 'warning' },
  failed: { icon: MailX, variant: 'error' },
  not_sent: { icon: Mail, variant: 'outline' },
} as const;

const subscribe = () => () => {};

export function ReportEmailStatusBadge({
  delivery,
}: {
  delivery: ReportEmailDelivery;
}) {
  const t = useTranslations('ws-reports');
  const { dateTime } = useFormatter();
  // The server does not know the viewer's timezone, so the time waits for it.
  const timeZone = useSyncExternalStore(
    subscribe,
    () => Intl.DateTimeFormat().resolvedOptions().timeZone,
    () => null
  );
  const status = getReportEmailStatus(delivery);
  if (!status) return null;

  const { icon: Icon, variant } = APPEARANCE[status];
  return (
    <Badge variant={variant} title={t(`email_status_${status}_hint`)}>
      <Icon />
      {status === 'sent' && delivery.delivered_at && timeZone
        ? t('email_status_sent_at', {
            date: dateTime(new Date(delivery.delivered_at), {
              dateStyle: 'medium',
              timeStyle: 'short',
              timeZone,
            }),
          })
        : t(`email_status_${status}`)}
    </Badge>
  );
}
