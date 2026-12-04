'use client';

import type { DocsGroupKey, DocsView } from '@tuturuuu/docs-core/list';
import { Card } from '@tuturuuu/ui/card';
import { cn } from '@tuturuuu/utils/format';
import { useTranslations } from 'next-intl';
import type { KeyboardEvent } from 'react';
import { DocsGridCard } from './docs-grid-card';
import { DocsRow } from './docs-row';
import type { DocsListItem } from './queries';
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

export type DocsGroup = { key: DocsGroupKey | null; docs: DocsListItem[] };

export function DocsList({
  wsId,
  hrefOf,
  view,
  groups,
  metaOf,
  showOwner,
}: {
  wsId: string;
  hrefOf: (documentId: string) => string;
  view: DocsView;
  groups: DocsGroup[];
  metaOf: (doc: DocsListItem) => DocumentMeta;
  /** Team spaces show an owner column; personal ones have only the viewer. */
  showOwner: boolean;
}) {
  const t = useTranslations('docs-list');
  return (
    // oxlint-disable-next-line jsx-a11y/no-static-element-interactions -- delegates arrow keys to the focused doc link
    <div className="space-y-6" onKeyDown={moveFocus}>
      {groups.map((group) => {
        const id = `docs-group-${group.key ?? 'all'}`;
        const items = group.docs.map((doc) => {
          const Item = view === 'grid' ? DocsGridCard : DocsRow;
          return (
            <Item
              key={doc.id}
              wsId={wsId}
              href={hrefOf(doc.id)}
              document={doc}
              meta={metaOf(doc)}
              showOwner={showOwner}
            />
          );
        });
        return (
          <section aria-labelledby={id} className="space-y-2" key={id}>
            <h2
              className={cn(
                'px-1 font-medium font-mono text-muted-foreground text-xs uppercase tracking-wider',
                !group.key && 'sr-only'
              )}
              id={id}
            >
              {group.key ? t(`group.${group.key}`) : t('group.all')}
            </h2>
            {view === 'grid' ? (
              <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                {items}
              </ul>
            ) : (
              <Card className="overflow-hidden">
                <ul className="divide-y divide-border/70">{items}</ul>
              </Card>
            )}
          </section>
        );
      })}
    </div>
  );
}
