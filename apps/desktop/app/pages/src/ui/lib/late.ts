import { useEffect, useState } from 'react';

/** Whether something is still awaited after `ms`. Until then its place is kept, and afterwards something else can stand there. */
export function useLate(waiting: boolean, ms = 600) {
  const [late, setLate] = useState(false);
  useEffect(() => {
    if (!waiting) { setLate(false); return; }
    const timer = setTimeout(() => setLate(true), ms);
    return () => clearTimeout(timer);
  }, [waiting, ms]);
  return waiting && late;
}
