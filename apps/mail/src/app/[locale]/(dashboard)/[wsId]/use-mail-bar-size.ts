'use client';

import { useLayoutEffect, useRef, useState } from 'react';

type BarSize = { control: number; width: number };

/**
 * Follows the width of the action bar's row and the height of its controls,
 * which grow on touch screens. Null until the first measurement.
 */
export function useMailBarSize() {
  const row = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<BarSize | null>(null);
  useLayoutEffect(() => {
    const element = row.current;
    if (!element) return;
    const measure = () => {
      const width = element.clientWidth;
      if (!width) return;
      const control =
        element.querySelector('[data-mail-bar-more]')?.clientHeight || 32;
      setSize((current) =>
        current?.width === width && current.control === control
          ? current
          : { control, width }
      );
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return { row, size };
}
