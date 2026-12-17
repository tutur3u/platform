import type { ManualCheck } from '../live/manual-checks.ts';

/**
 * Releases someone opened in production and checked by hand, for apps
 * whose version the page cannot read (live/manual-checks.ts has the rules). Add a record only
 * after using the feature live, for items that cite commits, and one with no items when an app ships a
 * newer release that nobody has checked. This file is public: `by` is a
 * GitHub login, never a name or an email.
 */
export const manualChecks: ManualCheck[] = [];
