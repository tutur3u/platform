// What counts as "there", "gone" and "lost". Nothing here touches a Mac, so the
// tests run it with a made-up app.
import {
  GREEN,
  LOSS_SEEN,
  NOT_TESTED,
  RED,
  Stop,
} from '../desktop-canary/signed-use/words.mjs';

/**
 * True only when `pattern` is not on a page that was read as a whole and shows
 * `marker`. `hasOnly` throws NOT TESTED when the page could not be read, so an
 * unread page is never taken for a loss.
 */
export function isGone(started, marker, pattern, seconds = 20) {
  if (started.shows(pattern, seconds)) return false;
  return started.hasOnly(marker, pattern);
}

/** After the update nothing may be missing. */
export function judgeUpdate(missing) {
  if (missing.length) throw new Stop(RED, `missing: ${missing.join(', ')}`);
  return GREEN;
}

/** The control counts only if exactly all entries are missing. */
export function judgeControl(missing, all) {
  if (!all.length) throw new Stop(NOT_TESTED, 'there were no entries');
  if (all.some((one) => !missing.includes(one)))
    throw new Stop(
      RED,
      'an entry is there although the data folder was moved away'
    );
  return LOSS_SEEN;
}

/** Processes of the app: its own, its engine's and the update helper's. */
export const ofTheApp = (list, product) =>
  list
    .split('\n')
    .map((line) => line.trim().replace(/^\d+ +/u, ''))
    .filter((args) => args.includes(product));
