'use client';

import {
  type HierarchyDocument,
  type KeyboardMove,
  keyboardMove,
  preflightMove,
} from '@tuturuuu/docs-core/hierarchy';
import { ChevronDown, ChevronRight, GripVertical } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import { cn } from '@tuturuuu/utils/format';
import { useTranslations } from 'next-intl';
import type { RefObject } from 'react';
import { Link } from '@/i18n/routing';
import type { HierarchyMoves } from './use-hierarchy-moves';

const KEY_MOVES: Record<string, KeyboardMove> = {
  ArrowUp: 'up',
  ArrowDown: 'down',
  ArrowRight: 'indent',
  ArrowLeft: 'outdent',
};

export function HierarchyRow({
  wsId,
  document,
  depth,
  hasChildren,
  open,
  selected,
  canManage,
  moves,
  dragged,
  onToggle,
  onNavigate,
}: {
  wsId: string;
  document: HierarchyDocument;
  depth: number;
  hasChildren: boolean;
  open: boolean;
  selected: boolean;
  canManage: boolean;
  moves: HierarchyMoves;
  dragged: RefObject<string | null>;
  onToggle: () => void;
  onNavigate: () => void;
}) {
  const t = useTranslations('document-hierarchy');
  const { documents, disabled, move } = moves;
  const name = document.name ?? t('untitled');

  return (
    <div
      className={cn(
        'flex items-center gap-1 rounded-md py-1',
        selected && 'bg-accent'
      )}
      // oxlint-disable-next-line shadcn/no-inline-styles -- pin-2c follow-up: design-preserving refactor
      style={{ paddingInlineStart: `${(depth - 1) * 16}px` }}
      onDragOver={(event) => {
        if (canManage && !disabled) event.preventDefault();
      }}
      onDrop={(event) => {
        event.preventDefault();
        const id = dragged.current;
        dragged.current = null;
        if (!id || !canManage || disabled) return;
        const box = event.currentTarget.getBoundingClientRect();
        const before = event.clientY < box.top + box.height / 3;
        void move(
          id,
          preflightMove({
            documents,
            id,
            parentId: before ? (document.parent_id ?? null) : document.id,
            beforeId: before ? document.id : null,
            canManage,
          })
        );
      }}
    >
      {hasChildren ? (
        <Button
          size="icon"
          variant="ghost"
          className="size-8 shrink-0"
          aria-label={open ? t('collapse', { name }) : t('expand', { name })}
          aria-expanded={open}
          onClick={onToggle}
        >
          {open ? (
            <ChevronDown className="size-4" />
          ) : (
            <ChevronRight className="size-4" />
          )}
        </Button>
      ) : (
        <span className="w-8 shrink-0" />
      )}
      <Link
        className="min-w-0 flex-1 truncate rounded-sm px-1 py-2 text-sm focus-visible:outline-2"
        href={`/${wsId}/${document.id}`}
        aria-current={selected ? 'page' : undefined}
        onClick={onNavigate}
      >
        {document.name || t('untitled')}
      </Link>
      {canManage && (
        <Button
          variant="ghost"
          size="icon"
          className="size-8 shrink-0"
          disabled={disabled}
          draggable={!disabled}
          data-document-id={document.id}
          aria-label={t('move-document', { name })}
          title={t('drag-help')}
          onDragStart={(event) => {
            dragged.current = document.id;
            event.dataTransfer.effectAllowed = 'move';
            event.dataTransfer.setData('text/plain', document.id);
          }}
          onDragEnd={() => {
            dragged.current = null;
          }}
          onKeyDown={(event) => {
            const direction = event.altKey ? KEY_MOVES[event.key] : undefined;
            if (!direction) return;
            event.preventDefault();
            void move(
              document.id,
              keyboardMove({
                documents,
                id: document.id,
                direction,
                canManage,
              }),
              event.currentTarget
            );
          }}
        >
          <GripVertical className="size-4" />
        </Button>
      )}
    </div>
  );
}
