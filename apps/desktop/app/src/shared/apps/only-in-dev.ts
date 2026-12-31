import { CHANNEL, type Channel } from '../news/entries.ts';
import type { AppId } from './list.ts';

/**
 * Apps whose page here only Tuturuuu (Dev) has so far. One line for each: every
 * other version is then built without that page, and nothing in it opens the
 * page or answers its calls. The app keeps its tile, which leads to the website
 * as before; one that the website doesn't have is hidden everywhere. Take the
 * line out once the page may be in every version.
 */
export const ONLY_IN_DEV: readonly AppId[] = [
  'vision', // desktop_vision_board
];

/** Whether this version has the page of this app, if there is one. */
export const isInBuild = (
  app: string,
  channel: Channel = CHANNEL,
  only: readonly string[] = ONLY_IN_DEV
): boolean => channel === 'dev' || !only.includes(app);
