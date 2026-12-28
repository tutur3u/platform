import { useEffect, useState } from 'react';

const OPEN = 'lumen:samples';

/** Opens the collections from anywhere, on the page that is open. */
export const openSamples = () => { window.dispatchEvent(new Event(OPEN)); };

/** Undefined until somebody asked for them the first time. */
export function useSamplesOpen() {
  const [open, setOpen] = useState<boolean>();
  useEffect(() => {
    const show = () => setOpen(true);
    window.addEventListener(OPEN, show);
    return () => window.removeEventListener(OPEN, show);
  }, []);
  return [open, setOpen] as const;
}
