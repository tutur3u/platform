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
  const [draft, setDraft] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const sending = useRef<string | null>(null);
  const text = draft ?? savedText;

  const commit = async (next = draft) => {
    if (next === null || sending.current === next) return;
    const parsed = parse(next);
    if (!parsed) return;
    if (parsed.value === saved && !failed && sending.current === null) {
      setDraft(null);
      return;
    }
    sending.current = next;
    setFailed(false);
    try {
      await onSave(parsed.value);
      setDraft((current) => (current === next ? null : current));
    } catch {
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

  return { commit, failed, setDraft, text };
}
