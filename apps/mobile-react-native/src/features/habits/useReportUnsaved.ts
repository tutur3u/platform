import { useEffect } from 'react';

/** Says whether something typed is not saved; false once the form is closed. */
export function useReportUnsaved(
  unsaved: boolean,
  onUnsavedChange: ((unsaved: boolean) => void) | undefined
): void {
  useEffect(() => {
    if (!unsaved || !onUnsavedChange) return;
    onUnsavedChange(true);
    return () => onUnsavedChange(false);
  }, [unsaved, onUnsavedChange]);
}
