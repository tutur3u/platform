'use client';

import { Button } from '@tuturuuu/ui/button';
import { useTranslations } from 'next-intl';
import { type ReactNode, useId } from 'react';

interface HomeGlanceSectionProps {
  children: ReactNode;
  /** Shown instead of the rows when there are none. */
  empty?: string;
  /** Shown instead of the rows when they could not be read. */
  error?: string;
  href: string;
  loading: boolean;
  onRetry?: () => void;
  title: string;
}

export function HomeGlanceSection({
  children,
  empty,
  error,
  href,
  loading,
  onRetry,
  title,
}: HomeGlanceSectionProps) {
  const t = useTranslations('dashboard.home_glance');
  const id = useId();
  return (
    <section aria-labelledby={id} className="min-w-0">
      <div className="mb-2 flex min-h-8 items-center justify-between gap-3">
        <h3 id={id} className="truncate font-bold text-base">
          {title}
        </h3>
        <a
          href={href}
          aria-label={t('see_all_in', { section: title })}
          className="shrink-0 rounded-md px-1.5 py-1 font-medium text-muted-foreground text-sm transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
        >
          {t('see_all')}
        </a>
      </div>
      {loading ? (
        <div role="status" aria-label={t('loading')} className="space-y-2">
          {[0, 1, 2].map((key) => (
            <div
              key={key}
              className="h-13 rounded-xl bg-muted motion-safe:animate-pulse"
            />
          ))}
        </div>
      ) : error ? (
        <div role="alert" className="space-y-2 py-1">
          <p className="text-muted-foreground text-sm">{error}</p>
          {onRetry && (
            <Button size="sm" variant="outline" onClick={onRetry}>
              {t('retry')}
            </Button>
          )}
        </div>
      ) : empty ? (
        <p className="py-1 text-muted-foreground text-sm">{empty}</p>
      ) : (
        children
      )}
    </section>
  );
}
