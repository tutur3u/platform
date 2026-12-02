'use client';

import { Badge } from '@tuturuuu/ui/badge';
import { useTranslations } from 'next-intl';

/** Marks a guest identity; a Tuturuuu account is the default and carries no badge. */
export default function AccountBadge({ type }: { type: 'GUEST' | 'PLATFORM' }) {
  const t = useTranslations('meet-together-plan-details');
  if (type !== 'GUEST') return null;

  return (
    <Badge variant="secondary" className="shrink-0">
      {t('guest_account')}
    </Badge>
  );
}
