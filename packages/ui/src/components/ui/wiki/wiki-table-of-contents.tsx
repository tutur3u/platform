'use client';

import { ChevronRight } from '@tuturuuu/icons';
import { cn } from '@tuturuuu/utils/format';
import type { WikiHeading } from '@tuturuuu/wiki-core/source';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';

export interface WikiTableOfContentsProps {
  /** Entries from `wikiTableOfContents(markdown)`. */
  headings: readonly WikiHeading[];
  /**
   * `sidebar` is the sticky right rail; `inline` is the collapsible block
   * shown under the page title on narrow screens.
   */
  variant?: 'sidebar' | 'inline';
  className?: string;
}

/** Highlights the last heading scrolled past the top of the viewport. */
function useActiveHeading(ids: readonly string[]) {
  const [active, setActive] = useState<string | null>(ids[0] ?? null);
  const key = ids.join('\u0000');
  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined' || ids.length === 0) return;
    const elements = ids
      .map((id) => document.getElementById(id))
      .filter((el): el is HTMLElement => el !== null);
    const observer = new IntersectionObserver(
      () => {
        let current: string | null = ids[0] ?? null;
        for (const el of elements)
          if (el.getBoundingClientRect().top <= 120) current = el.id;
        setActive(current);
      },
      { rootMargin: '0px 0px -70% 0px', threshold: [0, 1] }
    );
    for (const el of elements) observer.observe(el);
    return () => observer.disconnect();
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- keyed by id list value
  }, [key]);
  return active;
}

const indent = ['ps-0', 'ps-3', 'ps-6'] as const;

function TocList({
  headings,
  active,
}: {
  headings: readonly WikiHeading[];
  active: string | null;
}) {
  const minDepth = Math.min(...headings.map((heading) => heading.depth));
  return (
    <ol className="space-y-1 text-sm">
      {headings.map((heading) => (
        <li key={heading.id}>
          <a
            aria-current={active === heading.id ? 'location' : undefined}
            className={cn(
              'block truncate rounded-md py-1 text-muted-foreground transition-colors hover:text-foreground',
              indent[Math.min(heading.depth - minDepth, indent.length - 1)],
              active === heading.id && 'font-medium text-foreground'
            )}
            href={`#${heading.id}`}
            title={heading.text}
          >
            {heading.text}
          </a>
        </li>
      ))}
    </ol>
  );
}

export function WikiTableOfContents({
  headings,
  variant = 'sidebar',
  className,
}: WikiTableOfContentsProps) {
  const t = useTranslations('wiki');
  const active = useActiveHeading(headings.map((heading) => heading.id));
  if (headings.length === 0) return null;

  if (variant === 'inline')
    return (
      <details
        className={cn('group rounded-lg border bg-card px-4 py-2', className)}
      >
        <summary className="flex cursor-pointer list-none items-center gap-2 py-1 font-medium text-sm [&::-webkit-details-marker]:hidden">
          <ChevronRight
            aria-hidden
            className="size-4 transition-transform group-open:rotate-90"
          />
          {t('on_this_page')}
        </summary>
        <nav aria-label={t('on_this_page')} className="pt-2 pb-1">
          <TocList active={active} headings={headings} />
        </nav>
      </details>
    );

  return (
    <nav aria-label={t('on_this_page')} className={cn('w-full', className)}>
      <p className="mb-2 font-semibold text-muted-foreground text-xs uppercase tracking-wide">
        {t('on_this_page')}
      </p>
      <TocList active={active} headings={headings} />
    </nav>
  );
}
