'use client';

import {
  closestCenter,
  DndContext,
  type DragEndEvent,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
} from '@dnd-kit/core';
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { cn } from '@tuturuuu/utils/format';
import {
  buildWikiTree,
  isWithinWikiPath,
  parentWikiPath,
  type WikiTreeNode,
  type WikiTreeRow,
} from '@tuturuuu/wiki-core/source';
import { useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import { toast } from '../sonner';
import type { WikiLinkClickHandler, WikiLinkComponent } from './wiki-link';
import { WikiPageTreeItem } from './wiki-page-tree-item';

export interface WikiPageTreeRow extends WikiTreeRow {
  icon?: string | null;
}

export interface WikiPageTreeActions {
  onAddChild?: (row: WikiPageTreeRow) => void;
  onMove?: (row: WikiPageTreeRow) => void;
  onArchive?: (row: WikiPageTreeRow) => void;
}

export interface WikiPageTreeProps extends WikiPageTreeActions {
  pages: readonly WikiPageTreeRow[];
  activePath?: string;
  /** Page href builder. Use `hrefBase` instead from server components. */
  hrefForPath?: (path: string) => string;
  /** Pages link to `<hrefBase>/<path>` when `hrefForPath` is absent. */
  hrefBase?: string;
  /** Optional router Link component for SPA transitions; defaults to plain `<a>`. */
  linkComponent?: WikiLinkComponent;
  /** Called on unmodified left-click of a tree link (e.g. close mobile drawer). */
  onLinkClick?: WikiLinkClickHandler;
  /** Hides drag handles and editing actions (Copy link stays). */
  readOnly?: boolean;
  /** Receives new sibling positions after a drag within one parent. */
  onReorder?: (positions: { id: string; position: number }[]) => void;
  className?: string;
}

/** Positions for `siblings` after moving `activeId` onto `overId`. */
export function reorderWikiSiblings(
  siblings: readonly WikiTreeRow[],
  activeId: string,
  overId: string
): { id: string; position: number }[] | null {
  const from = siblings.findIndex((row) => row.id === activeId);
  const to = siblings.findIndex((row) => row.id === overId);
  if (from < 0 || to < 0 || from === to) return null;
  return arrayMove([...siblings], from, to).map((row, index) => ({
    id: row.id,
    position: (index + 1) * 1000,
  }));
}

export function WikiPageTree({
  pages,
  activePath,
  hrefForPath,
  hrefBase = '',
  linkComponent,
  onLinkClick,
  readOnly = false,
  onReorder,
  className,
  ...actions
}: WikiPageTreeProps) {
  const t = useTranslations('wiki.tree');
  const tree = useMemo(() => buildWikiTree(pages), [pages]);
  const [toggled, setToggled] = useState<Record<string, boolean>>({});
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );
  const dragDisabled = readOnly || !onReorder;
  const href = (path: string) =>
    hrefForPath ? hrefForPath(path) : `${hrefBase}/${path}`;

  const isExpanded = (path: string) =>
    toggled[path] ?? (activePath ? isWithinWikiPath(activePath, path) : false);

  const copyLink = async (row: WikiPageTreeRow) => {
    try {
      await navigator.clipboard.writeText(
        new URL(href(row.path), window.location.origin).toString()
      );
      toast.success(t('link_copied'));
    } catch {
      toast.error(t('link_copy_failed'));
    }
  };

  const handleDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || !onReorder) return;
    const moved = pages.find((row) => row.id === active.id);
    const target = pages.find((row) => row.id === over.id);
    if (!moved || !target) return;
    const parent = parentWikiPath(moved.path);
    if (parentWikiPath(target.path) !== parent) return;
    const siblings = buildWikiTree(
      pages.filter((row) => parentWikiPath(row.path) === parent)
    );
    const positions = reorderWikiSiblings(siblings, moved.id, target.id);
    if (positions) onReorder(positions);
  };

  const renderLevel = (
    nodes: WikiTreeNode<WikiPageTreeRow>[],
    depth: number
  ) => (
    <SortableContext
      items={nodes.map((node) => node.id)}
      strategy={verticalListSortingStrategy}
    >
      <ul className="space-y-0.5">
        {nodes.map((node) => (
          <WikiPageTreeItem
            key={node.id}
            {...actions}
            active={node.path === activePath}
            depth={depth}
            draggable={!dragDisabled}
            expanded={isExpanded(node.path)}
            href={href(node.path)}
            linkComponent={linkComponent}
            node={node}
            onCopyLink={copyLink}
            onLinkClick={onLinkClick}
            onToggle={(path) =>
              setToggled((current) => ({
                ...current,
                [path]: !isExpanded(path),
              }))
            }
            readOnly={readOnly}
          >
            {renderLevel(node.children, depth + 1)}
          </WikiPageTreeItem>
        ))}
      </ul>
    </SortableContext>
  );

  if (tree.length === 0)
    return (
      <p className={cn('px-2 py-4 text-muted-foreground text-sm', className)}>
        {t('empty')}
      </p>
    );

  return (
    <nav aria-label={t('label')} className={cn('min-w-0', className)}>
      <DndContext
        collisionDetection={closestCenter}
        onDragEnd={handleDragEnd}
        sensors={sensors}
      >
        {renderLevel(tree, 0)}
      </DndContext>
    </nav>
  );
}
