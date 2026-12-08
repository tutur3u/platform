'use client';

import { useQuery } from '@tanstack/react-query';
import {
  documentHierarchyQueryKey,
  type DocumentMove,
  type MoveResult,
} from '@tuturuuu/docs-core/hierarchy';
import { persistDocumentMove } from '@tuturuuu/docs-core/persist-move';
import {
  listAllWorkspaceDocuments,
  updateWorkspaceDocumentInTab,
} from '@tuturuuu/internal-api/documents';
import { useLayoutEffect, useRef, useState } from 'react';

export type MoveState =
  | { kind: 'idle' }
  | { kind: 'pending' }
  | {
      kind: 'error';
      attempt: { id: string; previous: DocumentMove; move: DocumentMove };
    }
  | {
      kind: 'denied';
      reason: Extract<MoveResult, { kind: 'denied' }>['reason'];
    }
  | { kind: 'success'; id: string; previous: DocumentMove };

const savedAs = (
  doc: { parent_id?: string | null; position?: number | null } | undefined,
  move: DocumentMove
) => doc?.parent_id === move.parent_id && doc?.position === move.position;

/**
 * The workspace's documents and the one move machine over them. A move is
 * confirmed by refetching, so an unknown save outcome still settles to the
 * stored state; keyboard moves return focus to the moved handle.
 */
export function useHierarchyMoves(
  wsId: string,
  canManage: boolean,
  onExpand: (id: string) => void
) {
  const query = useQuery({
    queryKey: documentHierarchyQueryKey(wsId),
    queryFn: () => listAllWorkspaceDocuments(wsId),
    retry: false,
  });
  const documents = query.data?.data ?? [];
  const [moveState, setMoveState] = useState<MoveState>({ kind: 'idle' });
  const moving = useRef(false);
  const keyboardOrigin = useRef<{
    id: string;
    navigation: HTMLElement | null;
  } | null>(null);

  const refresh = () => {
    void query.refetch().then((result) => {
      if (result.isError) return;
      const attempt = moveState.kind === 'error' ? moveState.attempt : null;
      const saved =
        attempt && result.data?.data.find((doc) => doc.id === attempt.id);
      setMoveState(
        attempt && saved && savedAs(saved, attempt.move)
          ? { kind: 'success', id: attempt.id, previous: attempt.previous }
          : { kind: 'idle' }
      );
    });
  };

  async function move(
    id: string,
    result: MoveResult,
    focusHandle?: HTMLButtonElement
  ) {
    if (!canManage || moving.current || query.isFetching) return;
    if (query.isError || !query.data) return;
    if (result.kind === 'denied') {
      setMoveState(result);
      return;
    }
    const document = documents.find((doc) => doc.id === id);
    if (!document) return;
    const previous = {
      parent_id: document.parent_id ?? null,
      position: result.previousPosition ?? document.position ?? null,
    };
    const attempt = { id, move: result.move, previous };
    keyboardOrigin.current = focusHandle
      ? { id, navigation: focusHandle.closest<HTMLElement>('nav') }
      : null;
    moving.current = true;
    setMoveState({ kind: 'pending' });
    try {
      const outcome = await persistDocumentMove({
        id,
        result,
        canManage,
        update: (documentId, payload) =>
          updateWorkspaceDocumentInTab(wsId, documentId, payload),
      });
      const refreshed = await query.refetch();
      const saved = refreshed.data?.data.find((doc) => doc.id === id);
      const confirmed =
        !refreshed.isError &&
        (outcome === 'saved' || savedAs(saved, attempt.move));
      setMoveState(
        confirmed
          ? { kind: 'success', id, previous }
          : { kind: 'error', attempt }
      );
      if (confirmed && outcome === 'saved' && result.move.parent_id)
        onExpand(result.move.parent_id);
    } catch {
      setMoveState({ kind: 'error', attempt });
      await query.refetch();
    } finally {
      moving.current = false;
    }
  }

  const disabled =
    moveState.kind === 'pending' ||
    moveState.kind === 'error' ||
    query.isFetching ||
    query.isError;

  useLayoutEffect(() => {
    if (disabled) return;
    const origin = keyboardOrigin.current;
    keyboardOrigin.current = null;
    if (!origin?.navigation?.isConnected) return;
    const handle = Array.from(
      origin.navigation.querySelectorAll<HTMLButtonElement>(
        'button[data-document-id]'
      )
    ).find((button) => button.dataset.documentId === origin.id);
    if (handle && !handle.disabled) handle.focus({ preventScroll: true });
  }, [disabled]);

  return { query, documents, moveState, move, refresh, disabled };
}

export type HierarchyMoves = ReturnType<typeof useHierarchyMoves>;
