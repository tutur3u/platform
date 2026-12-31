import type { Channel } from '../../shared/news/entries.ts';

/**
 * Val answers in Chat only in Tuturuuu (Dev). The other versions get it once
 * the agreement also covers saved answers. Settings for Val don't depend on it.
 */
export const inChat = <T>(val: T, channel: Channel): { val?: T } =>
  channel === 'dev' ? { val } : {};
