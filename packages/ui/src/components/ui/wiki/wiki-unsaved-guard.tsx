'use client';

import { type MouseEvent, useCallback, useEffect, useState } from 'react';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '../alert-dialog';
import { isPlainLeftClick } from './wiki-link';

export type WikiPendingNavigation = () => void;
export type WikiDirtyPromptHandler = (proceed: WikiPendingNavigation) => void;

const activeDirtyGuards = new Set<WikiDirtyPromptHandler>();

/** Registers an active dirty Wiki editor's confirmation handler. */
export function registerWikiDirtyGuard(
  handler: WikiDirtyPromptHandler
): () => void {
  activeDirtyGuards.add(handler);
  return () => {
    activeDirtyGuards.delete(handler);
  };
}

/** True while a mounted Wiki editor has unsaved changes. */
export function hasActiveWikiDirtyGuard(): boolean {
  return activeDirtyGuards.size > 0;
}

/**
 * Guards an imperative in-app Wiki navigation (e.g. space selector change or
 * add-child action). Runs `proceed` immediately when no dirty editor is active;
 * otherwise consults every active editor's confirmation dialog in sequence,
 * running `proceed` only if all confirm, and returns `false`.
 */
export function guardWikiNavigation(proceed: WikiPendingNavigation): boolean {
  const handlers = Array.from(activeDirtyGuards);
  if (handlers.length === 0) {
    proceed();
    return true;
  }
  const runNext = (index: number) => {
    const handler = handlers[index];
    if (!handler) {
      proceed();
      return;
    }
    if (!activeDirtyGuards.has(handler)) {
      runNext(index + 1);
      return;
    }
    handler(() => runNext(index + 1));
  };
  runNext(0);
  return false;
}

/**
 * Guards an in-app Wiki `<Link>` click when a dirty editor is active.
 * Preserves modified clicks (new tab/window) and clean clicks without calling
 * `preventDefault`. When dirty, prevents default link navigation and triggers
 * the active editor's discard confirmation with `proceed`.
 */
export function guardWikiLinkClick(
  event: MouseEvent<HTMLAnchorElement>,
  proceed: WikiPendingNavigation
): boolean {
  if (!isPlainLeftClick(event)) return true;
  if (!hasActiveWikiDirtyGuard()) return true;
  event.preventDefault();
  return guardWikiNavigation(proceed);
}

/**
 * Protects a Wiki editor against both browser unload (`beforeunload`) and
 * in-app client router transitions while `dirty` is true and `disabled` is
 * false.
 */
export function useWikiUnsavedGuard({
  dirty,
  disabled = false,
}: {
  dirty: boolean;
  disabled?: boolean;
}) {
  const [pending, setPending] = useState<WikiPendingNavigation | null>(null);
  const active = dirty && !disabled;

  useEffect(() => {
    if (!active) {
      setPending(null);
      return;
    }
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', warn);
    const unregister = registerWikiDirtyGuard((proceed) => {
      setPending(() => proceed);
    });
    return () => {
      window.removeEventListener('beforeunload', warn);
      unregister();
    };
  }, [active]);

  const cancel = useCallback(() => setPending(null), []);
  const discard = useCallback(() => {
    const next = pending;
    setPending(null);
    next?.();
  }, [pending]);

  return {
    open: pending !== null,
    cancel,
    discard,
  };
}

export function WikiUnsavedChangesDialog({
  open,
  title,
  description,
  cancelLabel,
  discardLabel,
  onCancel,
  onDiscard,
}: {
  open: boolean;
  title: string;
  description: string;
  cancelLabel: string;
  discardLabel: string;
  onCancel: () => void;
  onDiscard: () => void;
}) {
  return (
    <AlertDialog
      onOpenChange={(nextOpen) => {
        if (!nextOpen) onCancel();
      }}
      open={open}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel onClick={onCancel}>
            {cancelLabel}
          </AlertDialogCancel>
          <AlertDialogAction
            onClick={(event) => {
              event.preventDefault();
              onDiscard();
            }}
            variant="destructive"
          >
            {discardLabel}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
