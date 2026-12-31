import { useEffect, useRef } from 'react';
import { BackHandler } from 'react-native';

/** Back closes this page for as long as it is open. */
export function useBack(onBack: () => void): void {
  const latest = useRef(onBack);
  latest.current = onBack;
  useEffect(() => {
    const step = BackHandler.addEventListener('hardwareBackPress', () => {
      latest.current();
      return true;
    });
    return () => step.remove();
  }, []);
}
