import { Toaster } from '@tuturuuu/ui/sonner';
import { useSyncExternalStore } from 'react';

const subscribe = (notify: () => void) => {
  const observer = new MutationObserver(notify);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
  return () => observer.disconnect();
};
const isDark = () => document.documentElement.classList.contains('dark');

/** The design system's toaster, following Lumen's own theme setting. */
export function ThemedToaster() {
  const dark = useSyncExternalStore(subscribe, isDark);
  return <Toaster theme={dark ? 'dark' : 'light'} position="bottom-center" closeButton richColors={false} />;
}
