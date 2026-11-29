'use client';

import {
  type HierarchyDocument,
  siblings,
} from '@tuturuuu/docs-core/hierarchy';
import { Button } from '@tuturuuu/ui/button';
import { LoadingRegion, SkeletonList } from '@tuturuuu/ui/skeleton';
import { useTranslations } from 'next-intl';
import { useRef } from 'react';
import { CreateChild } from './create-child';
import { HierarchyRow } from './hierarchy-row';
import type { HierarchyMoves } from './use-hierarchy-moves';

export function HierarchyTree({
  wsId,
  canManage,
  moves,
  rows,
  openIds,
  selectedId,
  onToggle,
  onNavigate,
}: {
  wsId: string;
  canManage: boolean;
  moves: HierarchyMoves;
  rows: { document: HierarchyDocument; depth: number }[];
  openIds: ReadonlySet<string>;
  selectedId: string | undefined;
  onToggle: (id: string, open: boolean) => void;
  onNavigate: () => void;
}) {
  const t = useTranslations('document-hierarchy');
  const dragged = useRef<string | null>(null);
  const { query, documents, refresh } = moves;

  return (
    <nav aria-label={t('pages')} className="flex min-h-0 flex-col gap-3">
      {canManage && (
        <CreateChild wsId={wsId} parentId={null} onCreated={refresh} />
      )}
      {query.isPending ? (
        <LoadingRegion srLabel={t('loading')}>
          <SkeletonList rows={6} withAvatar={false} withSubtitle={false} />
        </LoadingRegion>
      ) : query.isError ? (
        <div role="alert" className="space-y-2">
          <p>{t('load-error')}</p>
          <Button onClick={refresh}>{t('refresh')}</Button>
        </div>
      ) : (
        <>
          {!rows.length && (
            <p className="text-muted-foreground text-sm">{t('empty')}</p>
          )}
          <ul className="min-h-0 overflow-auto">
            {rows.map(({ document, depth }) => (
              <li key={document.id}>
                <HierarchyRow
                  wsId={wsId}
                  document={document}
                  depth={depth}
                  hasChildren={siblings(documents, document.id).length > 0}
                  open={openIds.has(document.id)}
                  selected={selectedId === document.id}
                  canManage={canManage}
                  moves={moves}
                  dragged={dragged}
                  onToggle={() =>
                    onToggle(document.id, !openIds.has(document.id))
                  }
                  onNavigate={onNavigate}
                />
              </li>
            ))}
          </ul>
        </>
      )}
    </nav>
  );
}
