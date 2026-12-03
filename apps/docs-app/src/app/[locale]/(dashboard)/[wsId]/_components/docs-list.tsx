'use client';

import { cn } from '@tuturuuu/utils/format';
import { useTranslations } from 'next-intl';
import type { KeyboardEvent } from 'react';
import type { DocsGroupKey, DocsView } from '../_lib/document-list-view';
import type { DocsListItem } from '../_lib/queries';
import { DocsGridCard } from './docs-grid-card';
import { DocsRow } from './docs-row';
import type { DocumentMeta } from './use-document-meta';

const NEXT = new Set(['ArrowDown', 'ArrowRight', 'j']);
const PREVIOUS = new Set(['ArrowUp', 'ArrowLeft', 'k']);

/**
 * Arrow keys (and j/k) move between docs across groups; Home and End jump to
 * the ends. Keys typed into a menu or field inside a row are left alone.
 */
function moveFocus(event: KeyboardEvent<HTMLElement>) {
  const target = event.target as HTMLElement;
  if (!target.matches('[data-docs-item]')) return;
  const items = [
    ...event.currentTarget.querySelectorAll<HTMLElement>('[data-docs-item]'),
  ];
  const index = items.indexOf(target);
  let next: HTMLElement | undefined;
  if (NEXT.has(event.key)) next = items[index + 1];
  else if (PREVIOUS.has(event.key)) next = items[index - 1];
  else if (event.key === 'Home') next = items[0];
  else if (event.key === 'End') next = items.at(-1);
  else return;
  event.preventDefault();
  next?.focus();
}

export function DocsList({
  wsId,
  view,
  groups,
  metaOf,
}: {
  wsId: string;
  view: DocsView;
  groups: { key: DocsGroupKey | null; docs: DocsListItem[] }[];
  metaOf: (doc: DocsListItem) => DocumentMeta;
}) {
  const t = useTranslations('docs-home');
  return (
    // oxlint-disable-next-line jsx-a11y/no-static-element-interactions -- delegates arrow keys to the focused doc link
    <div className="space-y-6" onKeyDown={moveFocus}>
      {groups.map((group) => {
        const heading = group.key ? t(`group.${group.key}`) : t('group.all');
        const id = `docs-group-${group.key ?? 'all'}`;
        return (
          <section aria-labelledby={id} className="space-y-2" key={id}>
            <h2
              className={cn(
                'px-1 font-medium text-muted-foreground text-xs uppercase tracking-wide',
                !group.key && 'sr-only'
              )}
              id={id}
            >
              {heading}
            </h2>
            {view === 'grid' ? (
              <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                {group.docs.map((doc) => (
                  <DocsGridCard
                    key={doc.id}
                    wsId={wsId}
                    document={doc}
                    meta={metaOf(doc)}
                  />
                ))}
              </ul>
            ) : (
              <ul className="divide-y overflow-hidden rounded-xl border bg-card shadow-elevation-1">
                {group.docs.map((doc) => (
                  <DocsRow
                    key={doc.id}
                    wsId={wsId}
                    document={doc}
                    meta={metaOf(doc)}
                  />
                ))}
              </ul>
            )}
          </section>
        );
      })}
    </div>
  );
}
