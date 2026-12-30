import { useCallback, useEffect, useRef, useState } from 'react';

export interface UseHydratedDraftOptions<T> {
  /** Current values coming from props or async data. */
  source: T;
  /** True once initial data for the form is available. */
  ready: boolean;
  /** Stable identifier for the record being edited (for example `entity?.id ?? 'new'`). */
  identity: string;
  /** Optional equality check between current draft and baseline. */
  isEqual?: (a: T, b: T) => boolean;
}

export interface HydratedDraftResult<T> {
  values: T;
  baseline: T;
  isDirty: boolean;
  setValues: React.Dispatch<React.SetStateAction<T>>;
  updateField: <K extends keyof T>(key: K, value: T[K]) => void;
  reset: (nextValues: T) => void;
}

function shallowEqual<T>(a: T, b: T): boolean {
  if (Object.is(a, b)) return true;
  if (
    typeof a !== 'object' ||
    a === null ||
    typeof b !== 'object' ||
    b === null
  ) {
    return false;
  }
  const aRecord = a as Record<string, unknown>;
  const bRecord = b as Record<string, unknown>;
  const aKeys = Object.keys(aRecord);
  const bKeys = Object.keys(bRecord);
  if (aKeys.length !== bKeys.length) return false;
  for (const key of aKeys) {
    if (!Object.is(aRecord[key], bRecord[key])) return false;
  }
  return true;
}

/**
 * Hydrates form state once when async data arrives for a given `identity`,
 * resets when switching to a different `identity`, and ignores subsequent
 * background refreshes for the same `identity` so typed input is never wiped.
 */
export function useHydratedDraft<T>({
  source,
  ready,
  identity,
  isEqual = shallowEqual,
}: UseHydratedDraftOptions<T>): HydratedDraftResult<T> {
  const [values, setValues] = useState<T>(source);
  const [baseline, setBaseline] = useState<T>(source);
  const hydratedIdentityRef = useRef<string | null>(ready ? identity : null);

  useEffect(() => {
    if (!ready) {
      // A closed form (or another record still loading) forgets the last one,
      // so opening that record again starts from its saved values.
      if (hydratedIdentityRef.current !== identity) {
        hydratedIdentityRef.current = null;
      }
      return;
    }
    if (hydratedIdentityRef.current === identity) return;
    hydratedIdentityRef.current = identity;
    setValues(source);
    setBaseline(source);
  }, [ready, identity, source]);

  const updateField = useCallback(<K extends keyof T>(key: K, value: T[K]) => {
    setValues((prev) => ({ ...prev, [key]: value }));
  }, []);

  const reset = useCallback((nextValues: T) => {
    setValues(nextValues);
    setBaseline(nextValues);
  }, []);

  return {
    values,
    baseline,
    isDirty: !isEqual(values, baseline),
    setValues,
    updateField,
    reset,
  };
}
