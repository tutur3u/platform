// What counts as a result, without any command of macOS, so the tests run it
// on made-up pages and folders.
import { rowWords } from '../desktop-canary/signed-use/steps.mjs';
import { NOT_TESTED, RED, Stop } from '../desktop-canary/signed-use/words.mjs';
import { changesIn, isOfLumen, isOursOutside, namesBelow } from './places.mjs';

/** About our own reading and pressing. */
export const could = (isDone, what) => {
  if (!isDone) throw new Stop(NOT_TESTED, what);
};
/** About the apps. */
export const must = (isDone, what) => {
  if (!isDone) throw new Stop(RED, what);
};

/**
 * Does one step while the network is off. Once that time is over, the way back
 * ends the apps, so a fault says nothing about them from then on.
 */
export async function inTime(action, isLate) {
  could(!isLate(), 'The time without a network is over');
  try {
    await action();
  } catch (error) {
    could(!isLate(), `After the time without a network: ${error?.message}`);
    throw error;
  }
}

const EQUAL_LOOKS = 3;
const MOST_LOOKS = 12;
/**
 * macOS writes some settings a moment after an app has quit, also in two goes.
 * So files rest only once three looks in a row are equal.
 */
export async function atRest(look, wait) {
  let last = look();
  let equal = 1;
  for (let looks = 1; looks < MOST_LOOKS; looks += 1) {
    await wait();
    const now = look();
    equal = changesIn(last, now).length ? 1 : equal + 1;
    if (equal === EQUAL_LOOKS) return now;
    last = now;
  }
  throw new Stop(NOT_TESTED, 'The files of a closed app do not come to rest');
}

/**
 * Looks at the names around the apps. Nothing of Lumen on its own may be there,
 * and nothing with our name where no look compares it.
 * The first look remembers all names, and later ones only note what is new.
 */
export function watchNames(home, note) {
  let known;
  return () => {
    const names = namesBelow(home);
    const ofLumen = names.filter(isOfLumen);
    must(!ofLumen.length, `Lumen is there: ${ofLumen.join()}`);
    const ours = names.filter(isOursOutside);
    could(!ours.length, `Our name outside the Library: ${ours.join()}`);
    known ??= new Set(names);
    for (const name of names.filter((one) => !known.has(one))) {
      known.add(name);
      note(`new name: ${name}`);
    }
  };
}

/** The app offers its lock once, after a minute. */
export function closeOffer(started) {
  if (started.shows('^Not Now$', 0)) started.hands('press', '^Not Now$');
}

/** Command-Q, and no offer that came at the last moment is in its way. */
export async function quit(started) {
  closeOffer(started);
  await started.quit();
}

/** With two open apps, Command-Q would reach the one in front. */
export async function quitInFront(started, comesToFront) {
  could(await comesToFront(started), 'The app did not come to the front');
  await quit(started);
}

/**
 * The sidebar shows the form of `app` and not the one of `other`. The button
 * above the list is always there, so the first look finds a form of the other
 * app also when the own one is lost. The last look is at the loaded list.
 */
export function assertOwn(started, app, other) {
  const isWithoutOther = (there) =>
    must(
      started.hasOnly(there, rowWords(other.title)),
      'The form of the other app is there'
    );
  isWithoutOther('^New form$');
  must(
    started.shows(rowWords(app.title), 20),
    `The form of ${app.owner} is not there`
  );
  isWithoutOther(rowWords(app.title));
}
