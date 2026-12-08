'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

/** Emitted values remembered while waiting for the parent to echo them back. */
const MAX_PENDING_ECHOES = 32;

/** Pause inside a composition after which the composing text is committed. */
export const DEFAULT_COMMITTED_VALUE_IDLE_MS = 600;

interface UseLocalTextInputOptions {
  /** Parent-owned value. `undefined` leaves the input uncontrolled. */
  value: string | undefined;
  onValueChange?: (value: string) => void;
  /**
   * Opt-in. Receives committed text only: every change made outside an IME
   * composition, the text when a composition ends (or the input loses focus),
   * and the composing text once typing pauses for `committedValueIdleMs`.
   * Use it to drive an expensive query (a server search) so half-composed
   * words are not searched, while `onValueChange` keeps the parent state equal
   * to the displayed text. Requires a controlled `value`.
   */
  onCommittedValueChange?: (value: string) => void;
  /** Idle pause before composing text is committed. Default 600 ms. */
  committedValueIdleMs?: number;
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
 * written back. Every change is reported to the parent, including the interim
 * updates of an IME composition, so parent-driven searches stay live.
 *
 * A parent value that was not reported by this input is treated as a reset and
 * replaces the text. That includes a value the parent transformed (trimmed,
 * lowercased): callers keep the raw text as the input state and transform only
 * the query derived from it. A reset that arrives during a composition is
 * applied when the composition ends, unless the user typed again first. The
 * parent must commit reported values in the order they were reported.
 *
 * `onCommittedValueChange` is an opt-in second channel for committed text; see
 * its option. Without it the hook behaves exactly as described above.
 */
export function useLocalTextInput({
  value,
  onValueChange,
  onCommittedValueChange,
  committedValueIdleMs = DEFAULT_COMMITTED_VALUE_IDLE_MS,
}: UseLocalTextInputOptions) {
  const isControlled = value !== undefined;
  const [text, setText] = useState(value ?? '');
  const composingRef = useRef(false);
  const lastEmittedRef = useRef(value ?? '');
  const lastParentValueRef = useRef(value);
  const pendingEchoesRef = useRef<string[]>([]);
  const deferredResetRef = useRef<string | null>(null);
  const onValueChangeRef = useRef(onValueChange);
  const onCommittedValueChangeRef = useRef(onCommittedValueChange);
  const lastCommittedRef = useRef(value ?? '');
  const idleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    onValueChangeRef.current = onValueChange;
  }, [onValueChange]);

  useEffect(() => {
    onCommittedValueChangeRef.current = onCommittedValueChange;
  }, [onCommittedValueChange]);

  const cancelIdleCommit = useCallback(() => {
    if (idleTimerRef.current === null) return;
    clearTimeout(idleTimerRef.current);
    idleTimerRef.current = null;
  }, []);

  useEffect(() => cancelIdleCommit, [cancelIdleCommit]);

  const commit = useCallback(
    (next: string) => {
      cancelIdleCommit();
      if (next === lastCommittedRef.current) return;
      lastCommittedRef.current = next;
      onCommittedValueChangeRef.current?.(next);
    },
    [cancelIdleCommit]
  );

  const adoptReset = useCallback(
    (next: string) => {
      cancelIdleCommit();
      pendingEchoesRef.current.length = 0;
      deferredResetRef.current = null;
      lastEmittedRef.current = next;
      // The parent set this value itself; it is not reported back.
      lastCommittedRef.current = next;
      setText(next);
    },
    [cancelIdleCommit]
  );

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
      // The held composing text must not be committed over the reset.
      cancelIdleCommit();
      deferredResetRef.current = value;
      return;
    }

    adoptReset(value);
  }, [value, adoptReset, cancelIdleCommit]);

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
      emit(next);
      if (!onCommittedValueChangeRef.current) return;
      if (!composingRef.current) {
        commit(next);
        return;
      }
      // Keyboards such as Gboard keep every word in a composition, so a pause
      // mid-word still commits the composing text.
      cancelIdleCommit();
      idleTimerRef.current = setTimeout(() => {
        idleTimerRef.current = null;
        commit(next);
      }, committedValueIdleMs);
    },
    [emit, commit, cancelIdleCommit, committedValueIdleMs]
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
      commit(currentText);
    },
    [adoptReset, emit, commit]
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
