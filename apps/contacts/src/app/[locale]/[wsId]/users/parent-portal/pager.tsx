'use client';

import { Button } from '@tuturuuu/ui/button';
import { useTranslations } from 'next-intl';
import type { ParentPortalPage } from './api';

/** Previous/next controls for a paged list; hidden when one page is enough. */
export function Pager({
  disabled = false,
  onOffset,
  page,
}: {
  disabled?: boolean;
  onOffset: (offset: number) => void;
  page: ParentPortalPage;
}) {
  const t = useTranslations('parent-portal');
  if (
    page.limit <= 0 ||
    page.total <= page.limit ||
    page.offset < 0 ||
    page.offset >= page.total
  ) {
    return null;
  }
  const pages = Math.ceil(page.total / page.limit);
  const current = Math.floor(page.offset / page.limit) + 1;
  return (
    <nav
      aria-label={t('pagination')}
      className="flex items-center justify-between gap-2 text-sm"
    >
      <Button
        disabled={disabled || page.offset === 0}
        onClick={() => {
          if (!disabled) onOffset(Math.max(0, page.offset - page.limit));
        }}
        size="sm"
        variant="outline"
      >
        {t('previous_page')}
      </Button>
      <span className="text-muted-foreground">
        {t('page_status', { page: current, pages, total: page.total })}
      </span>
      <Button
        disabled={disabled || page.offset + page.limit >= page.total}
        onClick={() => {
          if (!disabled) onOffset(page.offset + page.limit);
        }}
        size="sm"
        variant="outline"
      >
        {t('next_page')}
      </Button>
    </nav>
  );
}
