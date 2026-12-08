'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

/** Emitted values remembered while waiting for the parent to echo them back. */
const MAX_PENDING_ECHOES = 32;

interface UseLocalTextInputOptions {
  /** Parent-owned value. `undefined` leaves the input uncontrolled. */
  value: string | undefined;
  onValueChange?: (value: string) => void;
}

/**
 * Keeps the text shown in a text input owned by the input itself.
 *
 * Vietnamese input methods such as UniKey (Telex) rewrite a word by sending
 * backspaces followed by replacement characters, without composition events.
 * If the displayed value is derived from parent state that is committed later
 * or re-created, React rewrites the DOM value between those keystrokes and the
 * word is garbled. The text shown here is updated synchronously from the DOM on
 * every change, and a parent value that echoes one already reported is never
 * written back. Every change outside a composition is reported to the parent.
 * Inside an IME composition (macOS Telex, Gboard) only the displayed text
 * follows the interim updates; the parent hears the committed text once, when
 * the composition ends, so a debounced search never fires on a half-composed
 * word.
 *
 * A parent value that was not reported by this input is treated as a reset and
 * replaces the text. That includes a value the parent transformed (trimmed,
 * lowercased): callers keep the raw text as the input state and transform only
 * the query derived from it. A reset that arrives during a composition is
 * applied when the composition ends, unless the user typed again first. The
 * parent must commit reported values in the order they were reported.
 */
export function useLocalTextInput({
  value,
  onValueChange,
}: UseLocalTextInputOptions) {
  const isControlled = value !== undefined;
  const [text, setText] = useState(value ?? '');
  const composingRef = useRef(false);
  const lastEmittedRef = useRef(value ?? '');
  const lastParentValueRef = useRef(value);
  const pendingEchoesRef = useRef<string[]>([]);
  const deferredResetRef = useRef<string | null>(null);
  const onValueChangeRef = useRef(onValueChange);

  useEffect(() => {
    onValueChangeRef.current = onValueChange;
  }, [onValueChange]);

  const adoptReset = useCallback((next: string) => {
    pendingEchoesRef.current.length = 0;
    deferredResetRef.current = null;
    lastEmittedRef.current = next;
    setText(next);
  }, []);

  useEffect(() => {
    if (value === undefined || value === lastParentValueRef.current) return;
    lastParentValueRef.current = value;

    const pending = pendingEchoesRef.current;
    const echoIndex = pending.indexOf(value);
    if (echoIndex >= 0) {
      pending.splice(0, echoIndex + 1);
      return;
    }

    if (composingRef.current) {
      deferredResetRef.current = value;
      return;
    }

    adoptReset(value);
  }, [value, adoptReset]);

  const emit = useCallback((next: string) => {
    if (next === lastEmittedRef.current) return;
    lastEmittedRef.current = next;
    const pending = pendingEchoesRef.current;
    pending.push(next);
    if (pending.length > MAX_PENDING_ECHOES) pending.shift();
    onValueChangeRef.current?.(next);
  }, []);

  const handleValueChange = useCallback(
    (next: string) => {
      deferredResetRef.current = null;
      setText(next);
      if (composingRef.current) return;
      emit(next);
    },
    [emit]
  );

  const handleCompositionStart = useCallback(() => {
    composingRef.current = true;
  }, []);

  const finishComposition = useCallback(
    (currentText: string) => {
      composingRef.current = false;
      const deferredReset = deferredResetRef.current;
      if (deferredReset !== null) {
        adoptReset(deferredReset);
        return;
      }
      setText(currentText);
      emit(currentText);
    },
    [adoptReset, emit]
  );

  const handleCompositionEnd = useCallback(
    (event: { currentTarget: { value: string } }) => {
      finishComposition(event.currentTarget.value);
    },
    [finishComposition]
  );

  /** A composition that never ends (some mobile keyboards) must not stick. */
  const handleBlur = useCallback(
    (event: { currentTarget: { value: string } }) => {
      if (!composingRef.current) return;
      finishComposition(event.currentTarget.value);
    },
    [finishComposition]
  );

  if (!isControlled) {
    return {
      value: undefined,
      onValueChange,
      onCompositionStart: undefined,
      onCompositionEnd: undefined,
      onBlur: undefined,
    };
  }

  return {
    value: text,
    onValueChange: handleValueChange,
    onCompositionStart: handleCompositionStart,
    onCompositionEnd: handleCompositionEnd,
    onBlur: handleBlur,
  };
}
