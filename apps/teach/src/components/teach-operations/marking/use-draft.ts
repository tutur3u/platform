'use client';

import { useEffect, useRef, useState } from 'react';

/**
 * Text being edited beside its saved value. The draft stays on screen until
 * it is saved, so a failed save never loses what the teacher wrote.
 */
export function useDraft<T>({
  onSave,
  parse,
  saved,
  text: savedText,
}: {
  onSave: (value: T) => Promise<unknown>;
  /** The value to save, or null while the text cannot be saved. */
  parse: (text: string) => { value: T } | null;
  saved: T;
  text: string;
}) {
  const [draft, updateDraft] = useState<string | null>(null);
  // Keep the save callback from the first keystroke. A background refresh
  // must not silently switch this draft to a colleague's newer revision.
  const started = useRef<typeof onSave | null>(null);
  const setDraft = (value: string) => {
    started.current ??= onSave;
    updateDraft(value);
  };
  const [failed, setFailed] = useState(false);
  const [conflict, setConflict] = useState(false);
  const sending = useRef<string | null>(null);
  const text = draft ?? savedText;

  const commit = async (next = draft, reapply = false) => {
    if (conflict && !reapply) return;
    if (reapply) started.current = onSave;
    if (next === null || sending.current === next) return;
    const parsed = parse(next);
    if (!parsed) return;
    if (parsed.value === saved && !failed && sending.current === null) {
      started.current = null;
      updateDraft(null);
      return;
    }
    sending.current = next;
    setFailed(false);
    try {
      await (started.current ?? onSave)(parsed.value);
      if (sending.current === next) started.current = null;
      updateDraft((current) => (current === next ? null : current));
      setConflict(false);
    } catch (error) {
      if (error instanceof Error && 'status' in error && error.status === 409) {
        setConflict(true);
      }
      setFailed(true);
    } finally {
      if (sending.current === next) sending.current = null;
    }
  };

  // Closing the panel or the page part saves what is still being typed.
  const latest = useRef(commit);
  useEffect(() => {
    latest.current = commit;
  });
  useEffect(() => () => void latest.current(), []);

  return {
    commit,
    conflict,
    reapply: () => commit(draft, true),
    failed,
    setDraft,
    text,
  };
}
