'use client';

import type { UpskiiContentItem } from '@tuturuuu/internal-api/upskii-content';
import { Progress } from '@tuturuuu/ui/progress';
import { cn } from '@tuturuuu/utils/format';
import { useFormatter, useNow, useTranslations } from 'next-intl';
import { useId } from 'react';
import { UpskiiCover } from './upskii-cover';
import { readUpskiiDetails } from './upskii-item-details';

export type UpskiiCardLayout = 'grid' | 'list';

/** "Updated 2 days ago", or null when Upskii sent no usable time. */
export function useUpskiiUpdated(updatedAt: string | null) {
  const t = useTranslations('meet.call.upskii');
  const format = useFormatter();
  const now = useNow({ updateInterval: 60_000 });
  if (!updatedAt) return null;
  const date = new Date(updatedAt);
  if (!Number.isFinite(date.getTime())) return null;
  return t('updated', {
    time: format.relativeTime(date < now ? date : now, now),
  });
}

/**
 * One class as a card (grid) or a row (list). The whole card is one button
 * named by the class title, so it reads and acts the same with a mouse, a
 * keyboard or a touch screen.
 */
export function UpskiiClassCard({
  item,
  layout,
  personal = false,
  onSelect,
}: {
  item: UpskiiContentItem;
  layout: UpskiiCardLayout;
  personal?: boolean;
  onSelect: (item: UpskiiContentItem) => void;
}) {
  const t = useTranslations('meet.call.upskii');
  const details = readUpskiiDetails(item);
  const updated = useUpskiiUpdated(item.updatedAt);
  const titleId = useId();
  const metaId = useId();
  const facts = [
    details.subject,
    details.grade ? t('grade', { grade: details.grade }) : null,
  ].filter(Boolean);
  const meta = facts.length ? facts.join(' · ') : updated;
  const grid = layout === 'grid' && !personal;

  return (
    <button
      type="button"
      onClick={() => onSelect(item)}
      aria-labelledby={titleId}
      aria-describedby={meta || details.progress !== null ? metaId : undefined}
      className={cn(
        'group flex w-full min-w-0 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
        grid
          ? 'h-full flex-col overflow-hidden rounded-xl border bg-card hover:border-foreground/20 hover:bg-muted/40'
          : 'min-h-14 items-center gap-3 rounded-xl px-2 py-2 hover:bg-muted',
        personal && 'border border-dashed bg-accent/30 px-3 hover:bg-accent/60'
      )}
    >
      <UpskiiCover
        title={item.title}
        imageUrl={details.imageUrl}
        personal={personal}
        className={
          grid ? 'aspect-video w-full text-xl' : 'size-11 rounded-lg text-sm'
        }
      />
      <span
        className={cn(
          'flex min-w-0 flex-1 flex-col gap-1',
          grid && 'px-3 pt-2.5 pb-3'
        )}
      >
        <span
          id={titleId}
          className={cn(
            'font-medium text-sm leading-snug',
            grid ? 'line-clamp-2' : 'truncate'
          )}
        >
          {item.title}
        </span>
        {(meta || details.progress !== null) && (
          <span id={metaId} className="truncate text-muted-foreground text-xs">
            {meta}
            {details.progress !== null && (
              <span className="sr-only">
                {t('progress', { percent: details.progress })}
              </span>
            )}
          </span>
        )}
        {details.progress !== null && (
          <Progress
            aria-hidden="true"
            value={details.progress}
            className={cn('h-1.5', grid ? 'mt-1' : 'max-w-40')}
          />
        )}
      </span>
    </button>
  );
}
