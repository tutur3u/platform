'use client';

import {
  createContext,
  type ReactNode,
  useContext,
  useLayoutEffect,
  useState,
} from 'react';

/**
 * Whether the sign-in card is at its second step. The card owns that state
 * and the page heading outside the card reads it. It belongs to one sign-in
 * page: without the provider, as on the SSO consent page, marking does nothing.
 */
const SecondStepShown = createContext(false);
const ChangeSecondStep = createContext<(by: 1 | -1) => void>(() => {});

export function SecondStepProvider({ children }: { children: ReactNode }) {
  const [mounted, setMounted] = useState(0);
  const [change] = useState(
    () => (by: 1 | -1) => setMounted((count) => count + by)
  );

  return (
    <ChangeSecondStep.Provider value={change}>
      <SecondStepShown.Provider value={mounted > 0}>
        {children}
      </SecondStepShown.Provider>
    </ChangeSecondStep.Provider>
  );
}

/** Marks the second step as shown for as long as the caller is mounted. */
export function useMarkSecondStep() {
  const change = useContext(ChangeSecondStep);

  // Before paint, so the heading never shows its first-step text here.
  useLayoutEffect(() => {
    change(1);
    return () => change(-1);
  }, [change]);
}

export function useSecondStepShown() {
  return useContext(SecondStepShown);
}
