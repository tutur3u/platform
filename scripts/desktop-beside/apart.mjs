// What happens when one app is used after the other. All that it does on a Mac
// comes in as `mac`, so the tests run it with made-up apps and folders.
import { join } from 'node:path';
import { GREEN } from '../desktop-canary/signed-use/words.mjs';
import { could, must } from './checks.mjs';
import {
  changeOneByte,
  fileToChange,
  giveWholeTime,
  onlySumDiffers,
} from './control.mjs';
import { CHANGE_SEEN } from './judge.mjs';

/** Each app starts twice, and the other one is compared after each start. */
export async function apart({ stable, canary, mac }) {
  const { assertKept, firstUse, keptBy, nextUse, quit, step } = mac;
  let ofStable;
  let ofCanary;
  await step('Stable writes its form', async () => {
    await quit(await firstUse(stable));
    ofStable = await keptBy(stable);
    must(
      !mac.hasPlaces(canary),
      'Stable left something under the name of Canary'
    );
  });
  await step('Canary starts empty and writes its form', async () => {
    await quit(await firstUse(canary));
    ofCanary = await keptBy(canary);
  });
  await step('Stable is as before', () => assertKept(stable, ofStable));
  await step('Stable has its own form only', async () => {
    await quit(await nextUse(stable));
    // Its own second use may change its files, so Canary's next start needs this.
    ofStable = await keptBy(stable);
  });
  await step('Canary is as before', () => assertKept(canary, ofCanary));
  await step('Canary has its own form only', async () => {
    await quit(await nextUse(canary));
  });
  await step('Stable is as before again', () => assertKept(stable, ofStable));
  return GREEN;
}

/** `library` is where the looks start, and `stable.data` its folder in there. */
export async function control({ stable, canary, library, mac }) {
  const { firstUse, keptBy, quit, step } = mac;
  let ofStable;
  let changed;
  await step('Stable writes its form', async () => {
    await quit(await firstUse(stable));
    ofStable = await keptBy(stable);
  });
  await step('one byte is changed', async () => {
    changed = fileToChange(ofStable, stable.data);
    giveWholeTime(join(library, changed));
    ofStable = await keptBy(stable);
    changeOneByte(library, changed);
  });
  await step('Canary starts empty and writes its form', async () => {
    await quit(await firstUse(canary));
    await keptBy(canary);
  });
  await step('the change is found', async () => {
    const now = await keptBy(stable);
    const changes = mac.compare(stable, ofStable, now);
    could(
      changes.length === 1 &&
        changes[0] === `changed ${changed}` &&
        onlySumDiffers(ofStable.get(changed), now.get(changed)),
      'The comparison found something else'
    );
  });
  return CHANGE_SEEN;
}
