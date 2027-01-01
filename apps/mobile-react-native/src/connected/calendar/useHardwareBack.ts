import { useEffect } from 'react';
import { BackHandler } from 'react-native';

/** The Back button of the phone leaves an inner page of the calendar. */
export function useHardwareBack(onBack: () => void): void {
  useEffect(() => {
    const subscription = BackHandler.addEventListener(
      'hardwareBackPress',
      () => {
        onBack();
        return true;
      }
    );
    return () => subscription.remove();
  }, [onBack]);
}
