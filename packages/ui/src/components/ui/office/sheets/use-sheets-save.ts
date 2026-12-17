'use client';

import { useEffect, useRef, useState } from 'react';
import type { SheetsWorkbook } from './workbook-model';
import type { SheetsSaveAdapter, SheetsSaveState } from './workbook-types';

type Phase =
  | { readonly kind: 'idle' }
  | { readonly kind: 'saving' }
  | { readonly kind: 'saved' }
  | { readonly kind: 'error'; readonly error: unknown };

export interface SheetsSaveController {
  readonly state: SheetsSaveState;
  /**
   * Sheet contents differ from the last accepted snapshot. The open tab is part
   * of the snapshot too, but looking at another tab is no edit to lose.
   */
  readonly unsaved: boolean;
  /** Absent when no adapter is configured, so no save control is offered. */
  readonly save: ((snapshot: SheetsWorkbook) => Promise<void>) | undefined;
}

/**
 * Explicit saves through an injected adapter. The workbook is dirty while it
 * differs from the last snapshot the adapter accepted; edits made during a
 * save stay dirty afterwards. Unmounting aborts an in-flight save.
 */
export function useSheetsSave(
  workbook: SheetsWorkbook,
  adapter: SheetsSaveAdapter | undefined,
  hasPendingEdit: boolean
): SheetsSaveController {
  const [baseline, setBaseline] = useState(workbook);
  const [phase, setPhase] = useState<Phase>({ kind: 'idle' });
  const inFlight = useRef<AbortController | null>(null);

  useEffect(() => () => inFlight.current?.abort(), []);

  const dirty = workbook !== baseline || hasPendingEdit;
  const state: SheetsSaveState =
    phase.kind === 'saving'
      ? { status: 'saving' }
      : dirty
        ? phase.kind === 'error'
          ? { status: 'error', error: phase.error }
          : { status: 'dirty' }
        : phase.kind === 'saved'
          ? { status: 'saved' }
          : { status: 'clean' };

  const save = adapter
    ? async (snapshot: SheetsWorkbook) => {
        if (inFlight.current || snapshot === baseline) return;
        const controller = new AbortController();
        inFlight.current = controller;
        setPhase({ kind: 'saving' });
        try {
          await adapter.save(snapshot, { signal: controller.signal });
          if (controller.signal.aborted) return;
          setBaseline(snapshot);
          setPhase({ kind: 'saved' });
        } catch (error) {
          if (controller.signal.aborted) return;
          setPhase({ kind: 'error', error });
        } finally {
          if (inFlight.current === controller) inFlight.current = null;
        }
      }
    : undefined;

  const unsaved = workbook.sheets !== baseline.sheets || hasPendingEdit;

  return { state, unsaved, save };
}
