import { createContext, type ReactNode, useContext } from 'react';
import { createPortal } from 'react-dom';

/** Keep command state with the page, even when its controls sit above the scroller. */
export const TitleSlot = createContext<HTMLElement | null | undefined>(undefined);

export function TitleActions({ children }: { children: ReactNode }) {
  const slot = useContext(TitleSlot);
  // A standalone page has no window frame.
  if (slot === undefined) return children;
  return slot && createPortal(children, slot);
}

export type TitleCommand = {
  label: string;
  disabled: boolean;
  run(): void;
};

export const RegisterCommand = createContext<
  ((command: TitleCommand | null) => void) | null
>(null);
