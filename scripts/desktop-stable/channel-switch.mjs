// Chooses Nightly in the Settings of a running Stable, as a person does.
import { setTimeout as sleep } from 'node:timers/promises';
import { note, picture } from '../desktop-canary/signed-use/mac.mjs';
import { NOT_TESTED, RED, Stop } from '../desktop-canary/signed-use/words.mjs';
import { PRODUCT } from '../desktop-nightly/app-info.mjs';

const could = (isDone, what) => {
  if (!isDone) throw new Stop(NOT_TESTED, what);
};

/**
 * Waits until a click would reach these words. Settings loads behind the window
 * and can be read there already. Something else there after 30 seconds counts as
 * a fault of the app, and the picture shows which one: another page in front, or
 * words that are out of sight. If macOS does not say what is there, nothing was
 * tested.
 */
function waitFor(started, words, what) {
  const { status, said } = started.told('top', '30', words);
  note(`${what}: ${said}`);
  if (status === 3) throw new Stop(RED, `${what} did not come to the front`);
  could(status === 0, `${what} was not seen in front`);
}
/** One click only: a second one could hide that the first did nothing. */
async function clickOnce(started, words, what, name) {
  waitFor(started, words, what);
  could(started.hands('front'), 'The app is not in front');
  picture(`${name}-before`);
  could(started.hands('click', words), `click ${what}`);
  await sleep(500);
  picture(`${name}-after`);
}

/** Up to the question whether to open it, which stays open. */
export async function chooseNightly(started) {
  could(started.hands('menu', PRODUCT, 'Check for updates'), 'the menu');
  could(started.shows('^Version channel', 30), 'Settings did not open');
  await clickOnce(started, '^Stable$', 'The channel in Settings', 'channel');
  await clickOnce(started, '^Nightly$', 'Nightly in the list', 'nightly');
  waitFor(started, '^Open Tuturuuu \\(Nightly\\)\\?$', 'The question');
  picture('question');
}
