'use client';

import { useEffect } from 'react';

/** Reports whether an editor holds unsaved edits, and again on every change. */
export function useUnsavedChange(
  unsaved: boolean,
  onUnsavedChange: ((unsaved: boolean) => void) | undefined
) {
  useEffect(() => {
    onUnsavedChange?.(unsaved);
  }, [unsaved, onUnsavedChange]);
}
