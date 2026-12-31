import assert from 'node:assert/strict';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { CLUB, TEAM, until, withApp } from './places-page-help.ts';
import { at } from './window-help.ts';

for (const name of ['tasks', 'calendar'] as const) {
  /** The app on this Mac: Calendar is a screen, and Tasks a page of ours. */
  const onThisMac = async (t: test.TestContext) => {
    const out = await withApp(t, name, 'here');
    out.press(name);
    await until(`${name} of this Mac`, () => out.marked().active === name);
    assert.equal(out.app.place?.(), 'mac');
    assert.equal(out.turns.word, null);
    return out;
  };

  test(`${name} of this Mac, then the own workspace`, async (t) => {
    const out = await onThisMac(t);
    out.pick('Anna');
    await until(
      'our page of the workspace',
      () => out.turns.word === 'personal' && out.isAt(name)
    );
    await sleep(150);
    assert.ok(out.isAt(name));
    assert.equal(out.app.place?.(), 'account');
    const { active, here } = out.marked();
    assert.deepEqual([active, here], [name, false]);
  });

  test(`${name} of this Mac, then another workspace`, async (t) => {
    const out = await onThisMac(t);
    out.pick('Garden');
    await until(
      'our page of Garden',
      () => out.turns.word === TEAM && out.isAt(name)
    );
    assert.equal(out.app.place?.(), 'account');
    // The website behind it goes to one more, and nobody has seen it yet.
    const page = out.web().at(-1);
    assert.ok(page);
    page.url = at(`/${name}/${CLUB}`);
    page.emit('did-navigate', {}, page.url);
    await until(
      'our page of Books',
      () => out.turns.word === CLUB && out.isAt(name)
    );
  });

  test(`${name} of a workspace, then another one`, async (t) => {
    const out = await withApp(t, name);
    out.pick('Garden');
    await until(
      'our page of Garden',
      () => out.turns.word === TEAM && out.isAt(name)
    );
    await sleep(150);
    assert.ok(out.isAt(name));
  });

  test(`${name} from a link on Home stays in another workspace`, async (t) => {
    const out = await withApp(t, name);
    out.press('platform');
    await until('Home', () => out.isAt('home'));
    // It is there already, so this step never ends anywhere.
    out.press('platform');
    await sleep(20);
    out.page.follow(`/${name}`);
    await until(name, () => out.isAt(name));
    out.pick('Garden');
    await until('Garden', () => out.turns.word === TEAM);
    await sleep(150);
    assert.ok(out.isAt(name));
  });
}
