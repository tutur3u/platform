import type { Store } from '../db/store';

export type LearningMode = 'off' | 'review' | 'auto';
export const MODE_SETTING = 'learning.mode';

export function learningMode(store: Store): LearningMode {
  const mode = store.getSetting(MODE_SETTING);
  return mode === 'review' || mode === 'auto' ? mode : 'off';
}
