'use client';

import { Badge } from '@tuturuuu/ui/badge';
import { useTranslations } from 'next-intl';

/** Stands in for a balance the server keeps from this member. */
export function HiddenWalletBalance() {
  const t = useTranslations('wallet-checkpoints');

  return (
    <Badge variant="outline" title={t('balance_hidden_description')}>
      {t('balance_hidden')}
    </Badge>
  );
}
