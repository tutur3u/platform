'use client';

import { ancestors, visibleDocuments } from '@tuturuuu/docs-core/hierarchy';
import { ChevronRight, Menu } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from '@tuturuuu/ui/sheet';
import { cn } from '@tuturuuu/utils/format';
import { useParams } from '@tuturuuu/start-bridge/next/navigation';
import { useTranslations } from 'next-intl';
import { type ReactNode, useState } from 'react';
import { Link } from '@/i18n/routing';
import {
  HierarchyMoveControls,
  HierarchyMoveStatus,
} from './hierarchy-move-controls';
import { HierarchyTree } from './hierarchy-tree';
import { useHierarchyMoves } from './use-hierarchy-moves';

export function DocumentHierarchy({
  wsId,
  canManage,
  children,
}: {
  wsId: string;
  canManage: boolean;
  children: ReactNode;
}) {
  const t = useTranslations('document-hierarchy');
  const selectedId = useParams<{ documentId?: string }>().documentId;
  const [expanded, setExpanded] = useState<Map<string, boolean>>(new Map());
  const [mobileOpen, setMobileOpen] = useState(false);
  const setOpen = (id: string, open: boolean) =>
    setExpanded((previous) => new Map(previous).set(id, open));
  const moves = useHierarchyMoves(wsId, canManage, (id) => setOpen(id, true));
  const { documents } = moves;
  const parents = selectedId ? ancestors(documents, selectedId) : [];
  const openIds = new Set([
    ...parents.map((doc) => doc.id).filter((id) => expanded.get(id) !== false),
    ...[...expanded].filter(([, open]) => open).map(([id]) => id),
  ]);
  const selected = documents.find((doc) => doc.id === selectedId);
  const tree = (
    <HierarchyTree
      wsId={wsId}
      canManage={canManage}
      moves={moves}
      rows={visibleDocuments(documents, openIds)}
      openIds={openIds}
      selectedId={selectedId}
      onToggle={setOpen}
      onNavigate={() => setMobileOpen(false)}
    />
  );

  return (
    // A document runs edge to edge in the shell, so the tree and breadcrumbs
    // carry their own gutter there.
    <div className="flex min-h-0 min-w-0 flex-1 gap-6">
      <aside
        className={cn(
          'hidden w-64 shrink-0 overflow-y-auto border-r pr-4 md:block',
          selectedId && 'py-4 pl-4'
        )}
      >
        {tree}
      </aside>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-4">
        <div
          className={cn('flex items-center gap-2', selectedId && 'px-3 pt-3')}
        >
          <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
            <SheetTrigger asChild>
              <Button
                variant="outline"
                size="icon"
                className="md:hidden"
                aria-label={t('pages')}
              >
                <Menu className="size-4" />
              </Button>
            </SheetTrigger>
            <SheetContent side="left" className="p-4">
              <SheetHeader>
                <SheetTitle>{t('pages')}</SheetTitle>
              </SheetHeader>
              {tree}
            </SheetContent>
          </Sheet>
          <nav aria-label={t('breadcrumbs')} className="min-w-0">
            <ol className="flex flex-wrap items-center gap-2 text-sm">
              <li>
                <Link href={`/${wsId}`}>{t('pages')}</Link>
              </li>
              {[...parents, ...(selected ? [selected] : [])].map((doc) => (
                <li key={doc.id} className="flex min-w-0 items-center gap-2">
                  <ChevronRight className="size-3 shrink-0" />
                  <Link
                    className="break-all"
                    href={`/${wsId}/${doc.id}`}
                    aria-current={doc.id === selectedId ? 'page' : undefined}
                  >
                    {doc.name || t('untitled')}
                  </Link>
                </li>
              ))}
            </ol>
          </nav>
        </div>
        {canManage && selected && (
          <HierarchyMoveControls
            wsId={wsId}
            selected={selected}
            moves={moves}
            canManage={canManage}
          />
        )}
        <HierarchyMoveStatus moves={moves} canManage={canManage} />
        {children}
      </div>
    </div>
  );
}
