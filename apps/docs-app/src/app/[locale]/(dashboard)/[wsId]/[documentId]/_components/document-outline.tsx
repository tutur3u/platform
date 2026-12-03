'use client';

import { cn } from '@tuturuuu/utils/format';
import { useTranslations } from 'next-intl';
import type { OutlineHeading } from './document-outline-model';

const INDENT = { 1: 'pl-2', 2: 'pl-5', 3: 'pl-8' } as const;

/** The doc's sections; the one in view is marked as current. */
export function DocumentOutline({
  headings,
  active,
  onSelect,
}: {
  headings: OutlineHeading[];
  active: number;
  onSelect: (heading: OutlineHeading) => void;
}) {
  const t = useTranslations('docs-editor');
  return (
    <nav aria-label={t('outline')}>
      <p className="mb-2 px-2 font-medium text-muted-foreground text-xs uppercase tracking-wide">
        {t('outline')}
      </p>
      <ol className="space-y-0.5">
        {headings.map((heading, index) => (
          <li key={`${heading.pos}`}>
            <button
              type="button"
              aria-current={index === active ? 'location' : undefined}
              onClick={() => onSelect(heading)}
              className={cn(
                'block w-full truncate rounded-md py-1 pr-2 text-left text-sm transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                INDENT[heading.level as 1 | 2 | 3],
                index === active
                  ? 'bg-muted font-medium text-foreground'
                  : 'text-muted-foreground'
              )}
            >
              {heading.text}
            </button>
          </li>
        ))}
      </ol>
    </nav>
  );
}
