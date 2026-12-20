'use client';

import { useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import {
  Archive,
  ChevronRight,
  FileText,
  FolderInput,
  GripVertical,
  Link,
  MoreHorizontal,
  Plus,
} from '@tuturuuu/icons';
import { cn } from '@tuturuuu/utils/format';
import type { WikiTreeNode } from '@tuturuuu/wiki-core/source';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { Button } from '../button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '../dropdown-menu';
import {
  isPlainLeftClick,
  type WikiLinkClickHandler,
  type WikiLinkComponent,
} from './wiki-link';
import type { WikiPageTreeActions, WikiPageTreeRow } from './wiki-page-tree';

export interface WikiPageTreeItemProps extends WikiPageTreeActions {
  node: WikiTreeNode<WikiPageTreeRow>;
  depth: number;
  href: string;
  active: boolean;
  expanded: boolean;
  readOnly: boolean;
  draggable: boolean;
  linkComponent?: WikiLinkComponent;
  onLinkClick?: WikiLinkClickHandler;
  onToggle: (path: string) => void;
  onCopyLink: (row: WikiPageTreeRow) => void;
  children?: ReactNode;
}

const depthIndent = ['ps-1', 'ps-4', 'ps-7', 'ps-10', 'ps-13', 'ps-16'];

export function WikiPageTreeItem({
  node,
  depth,
  href,
  active,
  expanded,
  readOnly,
  draggable,
  linkComponent,
  onLinkClick,
  onToggle,
  onCopyLink,
  onAddChild,
  onMove,
  onArchive,
  children,
}: WikiPageTreeItemProps) {
  const t = useTranslations('wiki.tree');
  const sortable = useSortable({ id: node.id, disabled: !draggable });
  const hasChildren = node.children.length > 0;
  const editable = !readOnly && Boolean(onAddChild || onMove || onArchive);
  const LinkElement = linkComponent ?? 'a';

  return (
    <li
      className={cn(sortable.isDragging && 'opacity-60')}
      ref={sortable.setNodeRef}
      style={{
        transform: CSS.Translate.toString(sortable.transform),
        transition: sortable.transition,
      }}
    >
      <div
        className={cn(
          'group flex h-8 items-center gap-0.5 rounded-md pe-1 text-sm transition-colors hover:bg-accent',
          depthIndent[Math.min(depth, depthIndent.length - 1)],
          active && 'bg-accent font-medium text-foreground'
        )}
      >
        {draggable && (
          <button
            {...sortable.attributes}
            {...sortable.listeners}
            aria-label={t('drag', { title: node.title })}
            className="flex size-5 shrink-0 cursor-grab items-center justify-center rounded text-muted-foreground opacity-0 focus-visible:opacity-100 group-hover:opacity-100"
            type="button"
          >
            <GripVertical aria-hidden className="size-3.5" />
          </button>
        )}
        <button
          aria-expanded={hasChildren ? expanded : undefined}
          aria-label={expanded ? t('collapse') : t('expand')}
          className={cn(
            'flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground hover:text-foreground',
            !hasChildren && 'invisible'
          )}
          onClick={() => onToggle(node.path)}
          tabIndex={hasChildren ? 0 : -1}
          type="button"
        >
          <ChevronRight
            aria-hidden
            className={cn(
              'size-3.5 transition-transform',
              expanded && 'rotate-90'
            )}
          />
        </button>
        <LinkElement
          aria-current={active ? 'page' : undefined}
          className="flex min-w-0 flex-1 items-center gap-2 truncate py-1 text-muted-foreground group-hover:text-foreground aria-[current=page]:text-foreground"
          href={href}
          onClick={
            onLinkClick
              ? (event) => {
                  if (isPlainLeftClick(event)) onLinkClick(href, event);
                }
              : undefined
          }
        >
          <FileText aria-hidden className="size-3.5 shrink-0" />
          <span className="truncate">{node.title}</span>
        </LinkElement>
        {editable && onAddChild && (
          <Button
            aria-label={t('add_child')}
            className="size-6 opacity-0 focus-visible:opacity-100 group-hover:opacity-100"
            onClick={() => onAddChild(node)}
            size="icon"
            variant="ghost"
          >
            <Plus aria-hidden className="size-3.5" />
          </Button>
        )}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              aria-label={t('more', { title: node.title })}
              className="size-6 opacity-0 focus-visible:opacity-100 group-hover:opacity-100 data-[state=open]:opacity-100"
              size="icon"
              variant="ghost"
            >
              <MoreHorizontal aria-hidden className="size-3.5" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-44">
            {editable && onAddChild && (
              <DropdownMenuItem onSelect={() => onAddChild(node)}>
                <Plus aria-hidden /> {t('add_child')}
              </DropdownMenuItem>
            )}
            {editable && onMove && (
              <DropdownMenuItem onSelect={() => onMove(node)}>
                <FolderInput aria-hidden /> {t('move')}
              </DropdownMenuItem>
            )}
            <DropdownMenuItem onSelect={() => onCopyLink(node)}>
              <Link aria-hidden /> {t('copy_link')}
            </DropdownMenuItem>
            {editable && onArchive && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  onSelect={() => onArchive(node)}
                  variant="destructive"
                >
                  <Archive aria-hidden /> {t('archive')}
                </DropdownMenuItem>
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {hasChildren && expanded && children}
    </li>
  );
}
