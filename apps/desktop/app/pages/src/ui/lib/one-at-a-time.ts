import { useCallback, useEffect, useRef, useState } from 'react';

let closeShown: (() => void) | undefined;

/** For previews and details that float over a chat: opening one closes the one before, so they never cover each other. */
export function useOneAtATime() {
  const [open, setOpen] = useState(false);
  const close = useRef(() => setOpen(false)).current;
  const onOpenChange = useCallback((next: boolean) => {
    if (next && closeShown !== close) {
      closeShown?.();
      closeShown = close;
    } else if (!next && closeShown === close) closeShown = undefined;
    setOpen(next);
  }, [close]);
  useEffect(() => () => { if (closeShown === close) closeShown = undefined; }, [close]);
  return { open, onOpenChange };
}
