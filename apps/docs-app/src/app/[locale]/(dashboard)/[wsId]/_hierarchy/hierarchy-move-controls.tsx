'use client';

import {
  type HierarchyDocument,
  keyboardMove,
  preflightMove,
} from '@tuturuuu/docs-core/hierarchy';
import { Button } from '@tuturuuu/ui/button';
import { useTranslations } from 'next-intl';
import { CreateChild } from './create-child';
import type { HierarchyMoves } from './use-hierarchy-moves';

const DIRECTIONS = ['up', 'down', 'indent', 'outdent'] as const;

/** Buttons and a parent picker that move the open document. */
export function HierarchyMoveControls({
  wsId,
  selected,
  moves,
  canManage,
}: {
  wsId: string;
  selected: HierarchyDocument;
  moves: HierarchyMoves;
  canManage: boolean;
}) {
  const t = useTranslations('document-hierarchy');
  const { documents, disabled, move, refresh } = moves;
  const step = (direction: (typeof DIRECTIONS)[number]) =>
    keyboardMove({ documents, id: selected.id, direction, canManage });
  const reparent = (parentId: string | null) =>
    preflightMove({ documents, id: selected.id, parentId, canManage });

  return (
    <div
      className="flex flex-wrap gap-2"
      role="group"
      aria-label={t('move-controls')}
    >
      <CreateChild wsId={wsId} parentId={selected.id} onCreated={refresh} />
      {DIRECTIONS.map((direction) => (
        <Button
          key={direction}
          variant="outline"
          size="sm"
          disabled={disabled || step(direction).kind === 'denied'}
          onClick={() => void move(selected.id, step(direction))}
        >
          {t(direction)}
        </Button>
      ))}
      <label className="flex items-center gap-2 text-sm">
        {t('move-to')}
        <select
          className="max-w-48 rounded-md border bg-background p-2"
          value=""
          disabled={disabled}
          onChange={(event) => {
            const value = event.target.value;
            if (value)
              void move(selected.id, reparent(value === 'root' ? null : value));
          }}
        >
          <option value="" disabled>
            {t('choose-parent')}
          </option>
          <option value="root">{t('root')}</option>
          {documents
            .filter((doc) => reparent(doc.id).kind === 'allowed')
            .map((doc) => (
              <option key={doc.id} value={doc.id}>
                {doc.name || t('untitled')}
              </option>
            ))}
        </select>
      </label>
    </div>
  );
}

/** The single move status: pending, failed, denied or undoable success. */
export function HierarchyMoveStatus({
  moves,
  canManage,
}: {
  moves: HierarchyMoves;
  canManage: boolean;
}) {
  const t = useTranslations('document-hierarchy');
  const { documents, disabled, move, refresh, moveState } = moves;
  switch (moveState.kind) {
    case 'idle':
      return null;
    case 'pending':
      return <p role="status">{t('moving')}</p>;
    case 'error':
      return (
        <div role="alert" className="space-y-2">
          <p>{t('move-error')}</p>
          <Button variant="outline" onClick={refresh}>
            {t('refresh')}
          </Button>
        </div>
      );
    case 'denied':
      return <p role="alert">{t(`denied-${moveState.reason}`)}</p>;
    case 'success':
      return (
        <div role="status" className="flex items-center gap-2">
          <span>{t('moved')}</span>
          <Button
            variant="outline"
            size="sm"
            disabled={disabled || !canManage}
            onClick={() => {
              const check = preflightMove({
                documents,
                id: moveState.id,
                parentId: moveState.previous.parent_id,
                restorePosition: moveState.previous.position,
                canManage,
              });
              void move(
                moveState.id,
                check.kind === 'allowed'
                  ? { kind: 'allowed', move: moveState.previous }
                  : check
              );
            }}
          >
            {t('undo')}
          </Button>
        </div>
      );
  }
}
