import { useEffect, useRef } from 'react';

/** Whether this part of the page is still there. A lock may take it during a wait. */
export function useIsHere() {
  const isHere = useRef(false);
  useEffect(() => {
    isHere.current = true;
    return () => {
      isHere.current = false;
    };
  }, []);
  return isHere;
}
