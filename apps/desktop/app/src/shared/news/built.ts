import type { Build } from './entries.ts';

/**
 * The builds that people got, with this one first. It is empty in the source:
 * `scripts/desktop-canary/news.mjs` writes this file in the copy that it builds.
 */
export const BUILT: readonly Build[] = [];
