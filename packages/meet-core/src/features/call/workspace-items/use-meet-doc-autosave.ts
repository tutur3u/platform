'use client';

import { saveMeetWorkspaceItemContent } from '@tuturuuu/internal-api/meet-call';
import type { RichTextEditorProps } from '@tuturuuu/ui/text-editor/editor';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createOwnSaves } from './own-save';

/**
 * With the editor's own 500ms change debounce, a save starts about 1.2s
 * after the last keystroke.
 */
const AUTOSAVE_DELAY_MS = 700;

/** The editor's document; null when it is empty. */
export type MeetDocContent = RichTextEditorProps['content'];
type JSONContent = NonNullable<MeetDocContent>;

export type MeetDocSaveState =
  | { kind: 'idle' }
  | { kind: 'pending' }
  | { kind: 'saving' }
  | { kind: 'saved' }
  | { kind: 'error' }
  | { kind: 'conflict' };

const EMPTY_DOC: JSONContent = { type: 'doc', content: [] };

/**
 * Debounced, version-checked saving for an embedded Doc outside a live
 * room. Each save names the version this editor last loaded or saved; a
 * conflict (someone saved first, or a live room now owns the body) stops
 * saving so the newer copy is never overwritten. This editor's own save,
 * stored although its answer was lost, is not a conflict. A failed save keeps
 * the draft for `retry`.
 */
export function useMeetDocAutosave({
  meetingId,
  instanceId,
  baseUpdatedAt,
  enabled,
}: {
  meetingId: string;
  instanceId: string;
  baseUpdatedAt: string | null;
  enabled: boolean;
}) {
  const base = useRef(baseUpdatedAt);
  const pending = useRef<JSONContent | null | undefined>(undefined);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const running = useRef(false);
  const halted = useRef(false);
  const [state, setState] = useState<MeetDocSaveState>({ kind: 'idle' });
  // The last save failed: true until one succeeds, so typing on or retrying
  // does not hide that the edits are not stored yet.
  const [failing, setFailing] = useState(false);
  const [savedAt, setSavedAt] = useState(baseUpdatedAt);

  const ownSaves = useMemo(
    () => createOwnSaves(meetingId, instanceId),
    [meetingId, instanceId]
  );
  const write = useCallback(
    (content: JSONContent | null) => {
      const body = content ?? EMPTY_DOC;
      return ownSaves.send(
        body,
        () =>
          saveMeetWorkspaceItemContent(meetingId, {
            app: 'docs',
            instanceId,
            content: JSON.stringify(body),
            ...(base.current ? { baseUpdatedAt: base.current } : {}),
          }),
        (stored) => {
          // Never without a base: that save would overwrite any copy.
          if ('updatedAt' in stored)
            base.current = stored.updatedAt ?? base.current;
        }
      );
    },
    [meetingId, instanceId, ownSaves]
  );

  const flush = useCallback(async () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    if (halted.current || running.current || pending.current === undefined)
      return;
    const next = pending.current;
    pending.current = undefined;
    running.current = true;
    setState({ kind: 'saving' });
    let failed = false;
    try {
      const result = await write(next);
      switch (result.status) {
        case 'saved':
          base.current = result.updatedAt ?? base.current;
          setSavedAt(base.current);
          setFailing(false);
          break;
        case 'conflict':
          halted.current = true;
          setState({ kind: 'conflict' });
          return;
      }
    } catch {
      failed = true;
      pending.current ??= next;
      setState({ kind: 'error' });
      setFailing(true);
    } finally {
      running.current = false;
    }
    if (failed) return;
    if (pending.current === undefined) setState({ kind: 'saved' });
    else void flush();
  }, [write]);

  const change = useCallback(
    (content: JSONContent | null) => {
      if (!enabled || halted.current) return;
      pending.current = content;
      setState({ kind: 'pending' });
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => void flush(), AUTOSAVE_DELAY_MS);
    },
    [enabled, flush]
  );

  // Leaving the stage saves a draft that has not been sent yet.
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
      if (!halted.current && !running.current && pending.current !== undefined)
        void write(pending.current).catch(() => undefined);
    },
    [write]
  );

  return { state, failing, savedAt, change, flush };
}
