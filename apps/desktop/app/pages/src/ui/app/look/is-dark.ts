import { useSyncExternalStore } from 'react';
import { lookVersion, watchLook } from '../../theme';

const isDark = () => document.documentElement.classList.contains('dark');

/** Whether the page is dark now, chosen here or by the system. */
export function useIsDark() {
  useSyncExternalStore(watchLook, lookVersion);
  return isDark();
}
