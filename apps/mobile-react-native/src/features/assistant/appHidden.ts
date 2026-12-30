import { AppState, type AppStateStatus } from 'react-native';

/**
 * Reports that the app is no longer visible. Android also reports `background`
 * while a system question covers the app, so the host passes its own signal there.
 */
export type SubscribeAppHidden = (listener: () => void) => () => void;

export const subscribeAppStateHidden: SubscribeAppHidden = (listener) => {
  const subscription = AppState.addEventListener(
    'change',
    (nextState: AppStateStatus) => {
      if (nextState === 'background') listener();
    }
  );
  return () => subscription.remove();
};
