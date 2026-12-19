'use client';

import { Badge } from '@tuturuuu/ui/badge';
import { useTranslations } from 'next-intl';
import type { SitePageStatus } from '@/lib/site/site-model';

const VARIANT = {
  draft: 'secondary',
  scheduled: 'warning',
  published: 'success',
  archived: 'outline',
} as const satisfies Record<SitePageStatus, string>;

export function SiteStatusBadge({ status }: { status: SitePageStatus }) {
  const t = useTranslations('wiki.site.status');
  return (
    <Badge size="sm" variant={VARIANT[status]}>
      {t(status)}
    </Badge>
  );
}
