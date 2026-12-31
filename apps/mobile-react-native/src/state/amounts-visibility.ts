import { useSyncExternalStore } from 'react';
import { AppState } from 'react-native';
import { Store } from './store';

/** The account whose amounts are shown, or nobody's. */
class AmountsVisibility extends Store<string | null> {
  constructor() {
    super(null);
  }

  readonly toggle = (userId: string): void =>
    this.set(this.getSnapshot() === userId ? null : userId);

  readonly hide = (): void => this.set(null);
}

const visibility = new AmountsVisibility();

/** The next sign-in starts with hidden amounts, also for the same account. */
export const hideAmounts = visibility.hide;

/** Whoever opens the app next starts with hidden amounts. */
export const hideAmountsInBackground = () =>
  AppState.addEventListener('change', (state) => {
    if (state === 'background') hideAmounts();
  });

/**
 * The one switch for amounts on every screen. They are hidden until the person
 * shows them, and hidden again after signing out, after the app was in the
 * background and after it restarts. Nothing about it is stored.
 */
export function useAmounts(userId: string) {
  const shownFor = useSyncExternalStore(
    visibility.subscribe,
    visibility.getSnapshot
  );
  return {
    showAmounts: shownFor === userId,
    toggleAmounts: () => visibility.toggle(userId),
  };
}
