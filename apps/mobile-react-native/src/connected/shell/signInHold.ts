import { createContext, useContext, useEffect } from 'react';

export interface SignInHold {
  /** The server refused the session while unsaved text was open. */
  readonly refused: boolean;
  /** Keeps the page open until the returned function is called. */
  readonly holdSignIn: () => () => void;
}

export const SignInHoldContext = createContext<SignInHold>({
  refused: false,
  holdSignIn: () => () => {},
});

/**
 * Call it with true while this page has text that is not saved. An ended session
 * then leaves the page open, and the shell says that the person has to sign in
 * again. Without it, the sign-in replaces the page and takes the text along.
 */
export function useHoldSignIn(hold: boolean): void {
  const { holdSignIn } = useContext(SignInHoldContext);
  useEffect(() => (hold ? holdSignIn() : undefined), [hold, holdSignIn]);
}
