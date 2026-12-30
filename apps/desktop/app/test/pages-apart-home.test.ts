import assert from 'node:assert/strict';
import test from 'node:test';
import { allowed, at, refused } from './pages-apart-help.ts';

test('each fresh arrow on Home allows one layout write only', async () => {
  const { ask, contents, view } = await at('/home', 'apps', [
    'home.customize',
    'home.open',
  ]);
  const arrow = () =>
    contents.emit(
      'before-input-event',
      {},
      {
        type: 'keyDown',
        key: 'ArrowDown',
        isAutoRepeat: false,
      }
    );
  assert.deepEqual(await ask('home.customize'), refused);
  for (let n = 0; n < 2; n++) {
    await new Promise((resolve) => setTimeout(resolve, 1050));
    arrow();
    assert.deepEqual(await ask('home.customize'), allowed('home.customize'));
    assert.deepEqual(await ask('home.customize'), refused);
  }
  arrow();
  assert.deepEqual(await ask('home.open'), refused);
  arrow();
  view.setBehind(true);
  view.setBehind(false);
  assert.deepEqual(await ask('home.customize'), refused);
});
