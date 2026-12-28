import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { withBoth } from './covers-help.ts';
import { signIn, website } from './fake-electron.ts';
import { tick } from './window-help.ts';

const { setLocked } = await import('../src/main/lock/state.ts');

/** The window right after a start: nobody knows yet whether somebody is signed in. */
async function justStarted(t: TestContext, person: string | null) {
  const { cookies } = website;
  const { get } = cookies;
  let known = () => {};
  const read = new Promise<void>((resolve) => {
    known = resolve;
  });
  cookies.get = async () => {
    await read;
    return get();
  };
  t.after(() => {
    cookies.get = get;
    setLocked(false);
  });
  const out = await withBoth(t, null);
  await signIn(person);
  /** The answer comes. */
  const learn = async () => {
    known();
    await tick();
    await tick();
  };
  return { ...out, learn };
}

test('an app chosen right after the start opens once the sign-in is known', async (t) => {
  for (const person of ['anna', null]) {
    const { learn, marked, pages, press, top } = await justStarted(t, person);
    press('tools');
    await tick();
    assert.deepEqual(pages.places, []);
    await learn();
    assert.deepEqual(pages.places, ['/tools'], `${person}`);
    assert.equal(top(), pages.view);
    assert.equal(marked().active, 'tools');
  }
});

test('the last choice counts, and it opens only once', async (t) => {
  const { app, learn, lumen, marked, pages, press, top } = await justStarted(
    t,
    null
  );
  press('forms');
  press('tools');
  await learn();
  assert.deepEqual(pages.places, ['/tools']);
  // The next change of the sign-in is no first answer.
  press('lumen');
  await signIn('anna');
  await tick();
  assert.deepEqual(pages.places, ['/tools']);
  assert.equal(top(), lumen.view);
  assert.equal(marked().active, 'lumen');
  app.window.destroy();
});

test('Lumen, opened after such a choice, stays in front', async (t) => {
  const { learn, lumen, pages, press, top } = await justStarted(t, null);
  press('tools');
  press('lumen');
  await tick();
  assert.equal(top(), lumen.view);
  await learn();
  assert.deepEqual(pages.places, []);
  assert.equal(top(), lumen.view);
});

test('without a choice the window starts as always', async (t) => {
  const { learn, marked, pages } = await justStarted(t, null);
  await learn();
  assert.deepEqual(pages.places, []);
  assert.equal(marked().active, 'platform');
});

test('a choice of before opens nothing once the app is locked', async (t) => {
  const { learn, pages, press } = await justStarted(t, 'anna');
  press('tools');
  setLocked(true);
  await learn();
  assert.deepEqual(pages.places, []);
});
