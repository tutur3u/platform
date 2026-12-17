'use client';
import type { DeploymentFeed } from '@tuturuuu/internal-api/infrastructure';
import { Button } from '@tuturuuu/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@tuturuuu/ui/select';
import { useTranslations } from 'next-intl';

export const PAGE_SIZES = ['25', '50', '100'] as const;
export type PageSize = (typeof PAGE_SIZES)[number];

export function FeedPagination({
  feed,
  size,
  disabled,
  onPage,
}: {
  feed: DeploymentFeed;
  size: PageSize;
  disabled: boolean;
  onPage: (cursor: string | null, size: PageSize) => void;
}) {
  const t = useTranslations('deployments.feed.pagination');
  const offset = feed.offset ?? 0;
  return (
    <nav
      aria-label={t('label')}
      className="flex flex-wrap items-center justify-between gap-3 text-sm"
    >
      <div className="flex items-center gap-2">
        <span className="text-muted-foreground">{t('page_size')}</span>
        <Select
          value={size}
          disabled={disabled}
          onValueChange={(value) => {
            const limit = PAGE_SIZES.find((item) => item === value);
            if (limit) onPage(null, limit);
          }}
        >
          <SelectTrigger aria-label={t('page_size')} className="h-8 w-20">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {PAGE_SIZES.map((item) => (
              <SelectItem key={item} value={item}>
                {item}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <span aria-live="polite" className="text-muted-foreground tabular-nums">
        {t('range', {
          start: offset + 1,
          end: offset + feed.rows.length,
          total: feed.matched ?? feed.rows.length,
        })}
      </span>
      <div className="flex items-center gap-2">
        <Button
          size="sm"
          variant="outline"
          disabled={disabled || !offset}
          onClick={() => onPage(feed.previousCursor ?? null, size)}
        >
          {t('previous')}
        </Button>
        <Button
          size="sm"
          variant="outline"
          disabled={disabled || !feed.nextCursor}
          onClick={() => onPage(feed.nextCursor ?? null, size)}
        >
          {t('next')}
        </Button>
      </div>
    </nav>
  );
}
