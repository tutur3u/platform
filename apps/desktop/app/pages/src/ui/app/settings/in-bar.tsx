import { createContext, type ReactNode, useContext } from 'react';
import { createPortal } from 'react-dom';

/** Where a page's own controls go in the bar of Settings, once that is there. */
export const BarPlace = createContext<HTMLElement | null>(null);

/** Shows these in the bar, before the button that closes Settings. */
export function InBar({ children }: { children: ReactNode }) {
  const place = useContext(BarPlace);
  return place && createPortal(children, place);
}
