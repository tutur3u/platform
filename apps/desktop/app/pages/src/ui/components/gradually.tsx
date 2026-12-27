import { type ReactNode, startTransition, useEffect, useState } from 'react';

/** Rows drawn at first, and in every step after that. */
const STEP = 20;

/** Draws the top of a long list at once and the rest in steps, so the page answers in between. */
export function Gradually({ children }: { children: ReactNode[] }) {
  const [drawn, setDrawn] = useState(STEP);
  const more = drawn < children.length;
  useEffect(() => {
    // Rows already drawn are the same elements, so a step only draws its own.
    if (more) startTransition(() => setDrawn(drawn + STEP));
  }, [more, drawn]);
  return children.slice(0, drawn);
}
