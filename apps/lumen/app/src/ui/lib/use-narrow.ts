import { useSyncExternalStore } from 'react';

const query = '(max-width: 639px)';

/** Whether the window is as narrow as a phone. */
export const useNarrow = () => useSyncExternalStore((notify) => {
  const media = matchMedia(query);
  media.addEventListener('change', notify);
  return () => media.removeEventListener('change', notify);
}, () => matchMedia(query).matches);
