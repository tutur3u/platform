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
