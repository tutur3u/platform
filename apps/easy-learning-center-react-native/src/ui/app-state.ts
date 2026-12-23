import { useEffect, useState } from 'react';
import { AppState, Platform } from 'react-native';

/**
 * Whether iOS may be showing the app in its switcher. Android has no state for
 * that; plugins/with-hidden-recents.js covers Android 13 and later.
 */
export function useInAppSwitcher(): boolean {
  const [state, setState] = useState(AppState.currentState);
  useEffect(() => {
    const subscription = AppState.addEventListener('change', setState);
    return () => subscription.remove();
  }, []);
  return (
    Platform.OS === 'ios' && (state === 'inactive' || state === 'background')
  );
}

/**
 * Runs when the app returns from the background, not after a brief
 * interruption such as the iOS Control Center.
 */
export function useReturnToApp(onReturn: () => void): void {
  useEffect(() => {
    let away = false;
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'background') away = true;
      if (state !== 'active' || !away) return;
      away = false;
      onReturn();
    });
    return () => subscription.remove();
  }, [onReturn]);
}
