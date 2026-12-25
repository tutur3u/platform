import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { FEED_URL } from './release-files.mjs';

/** The app looks for an update here at every start, also without an account. */
const UPDATES = new URL(FEED_URL).hostname;
/** Cloudflare, which serves the website, asks for reports of failures. */
const REPORTS = 'a.nel.cloudflare.com';
const bare = (name) => name.replace(/\.$/u, '').toLowerCase();

export const isOurs = (name) => /(^|\.)tuturuuu\.com$/u.test(bare(name));
export const isForUpdates = (name) => bare(name) === UPDATES;
/**
 * What the app may not look up before somebody signs in. A failed look for an
 * update is reported, so that name is allowed only while there is no list.
 */
export const strangers = (names, isListThere) =>
  names.filter(
    (name) => !isForUpdates(name) && (isListThere || bare(name) !== REPORTS)
  );
/**
 * For names that may come from any program of the Mac. Without an answer nobody
 * asks for a report, so that name is never allowed here.
 */
export const othersOfOurs = (names) =>
  names.filter(
    (name) => (isOurs(name) && !isForUpdates(name)) || bare(name) === REPORTS
  );

/** Only the pages of the website write here, not the look for an update. */
const WEBSITE = 'Partitions/tuturuuu-desktop';
/** How many files hold a cookie, a page or anything else of the website. */
export function websiteFiles(support) {
  const root = join(support, WEBSITE);
  if (!existsSync(root)) return 0;
  return readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .filter(({ parentPath, name }) => {
      try {
        return readFileSync(join(parentPath, name)).includes(UPDATES);
      } catch (error) {
        // The app may be running and may have just removed it.
        if (error.code === 'ENOENT') return false;
        throw error;
      }
    }).length;
}
