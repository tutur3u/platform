// What happens while both apps are open, and after one of them has quit. All
// that it does on a Mac comes in as `mac`, so the tests run it with made-up apps.
import { GREEN } from '../desktop-canary/signed-use/words.mjs';
import { must } from './checks.mjs';

export async function together({ stable, canary, mac }) {
  const { assertKept, firstUse, keptBy, nextUse, quit, quitInFront, step } =
    mac;
  let ofStable;
  let one;
  let two;
  const assertWorks = (left, app) => {
    must(left.isRunning(), 'The other app ended too');
    mac.assertOwn(left, app);
  };
  await step('both are open and write', async () => {
    one = await firstUse(stable);
    two = await firstUse(canary);
    must(one.isRunning() && two.isRunning(), 'One app ended the other');
    mac.assertOwn(one, stable);
    mac.assertOwn(two, canary);
  });
  await step('Canary quits alone', async () => {
    await quitInFront(two);
    await mac.pause();
    assertWorks(one, stable);
  });
  await step('Canary opens beside Stable', async () => {
    two = await nextUse(canary);
    must(one.isRunning(), 'Canary ended Stable');
  });
  await step('Stable quits alone', async () => {
    await quitInFront(one);
    // Before anything else, so a change by Canary from here on shows later.
    ofStable = await keptBy(stable);
    assertWorks(two, canary);
  });
  await step('Canary quits and Stable is as before', async () => {
    await quitInFront(two);
    await assertKept(stable, ofStable);
  });
  await step('the files of Canary are deleted', async () => {
    mac.deleteCanary();
    await assertKept(stable, ofStable);
  });
  await step('Stable works after the files of Canary are deleted', async () => {
    await quit(await nextUse(stable));
  });
  return GREEN;
}
