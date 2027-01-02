import assert from 'node:assert/strict';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { until, withApp } from './places-page-help.ts';

const PACES = {
  'the page has loaded anew before the step to Home': [1, 40, 5],
  'the step to Home comes while the page loads anew': [1, 20, 60],
  'the step to Home comes before the page has saved': [40, 1, 5],
} as const;

test('this Mac, chosen on Home, opens its Home and not the app left there', async (t) => {
  const out = await withApp(t, 'calendar');
  const isAtHomeHere = () => out.app.place?.() === 'mac' && out.isAt('home');
  // This Mac was left at its Calendar.
  out.pick('Only on this Mac');
  await until('Home of this Mac', isAtHomeHere);
  out.press('calendar');
  await until('its Calendar', () => out.front() === 'this mac');
  assert.equal(out.app.desk().screen, 'calendar');
  // A workspace, its Calendar, and then Home.
  out.pick('Garden');
  await until('Calendar there', () => out.isAt('calendar'));
  out.press('platform');
  await until('Home there', () => out.isAt('home'));
  assert.equal(out.app.place?.(), 'account');

  out.pick('Only on this Mac');
  await until('Home of this Mac again', isAtHomeHere);
  await sleep(150);
  assert.ok(isAtHomeHere());
  assert.equal(out.marked().active, 'platform');
  // Asked last, because this also brings the screens of this Mac to the front.
  assert.equal(out.app.desk().screen, 'home');
});

test('this Mac, chosen in an app, still opens as it was left', async (t) => {
  const out = await withApp(t, 'tasks');
  out.pick('Only on this Mac');
  await until('Home of this Mac', () => out.isAt('home'));
  out.press('calendar');
  await until('its Calendar', () => out.front() === 'this mac');
  out.pick('Garden');
  await until('the account', () => out.app.place?.() === 'account');
  out.press('tasks');
  await until('Tasks there', () => out.isAt('tasks'));
  out.pick('Only on this Mac');
  await until('its Calendar again', () => out.front() === 'this mac');
  assert.equal(out.app.desk().screen, 'calendar');
});

for (const name of ['calendar', 'tasks'] as const) {
  for (const [what, [save, go, load]] of Object.entries(PACES))
    test(`${name}, then this Mac: ${what}`, async (t) => {
      const out = await withApp(t, name);
      Object.assign(out.page, { save, go, load });
      out.pick('Only on this Mac');
      await until('Home of this Mac', () => out.isAt('home'));
      assert.equal(out.app.place?.(), 'mac');
      assert.equal(out.turns.word, null);
      // Pressed once, Home is there, and it stays.
      out.press('platform');
      await sleep(150);
      assert.ok(out.isAt('home'));
    });

  test(`${name}, then this Mac, and Home is pressed at once`, async (t) => {
    const out = await withApp(t, name);
    Object.assign(out.page, { save: 1, go: 20, load: 60 });
    out.pick('Only on this Mac');
    await sleep(35);
    out.press('platform');
    await until('Home of this Mac', () => out.isAt('home'));
    await sleep(150);
    assert.ok(out.isAt('home'));
    assert.equal(out.app.place?.(), 'mac');
  });

  test(`${name} keeps its workspace while something is unsaved`, async (t) => {
    const out = await withApp(t, name);
    const { loads } = out.page;
    out.page.saves = false;
    out.pick('Only on this Mac');
    await sleep(150);
    assert.ok(out.isAt(name));
    assert.equal(out.page.loads, loads);
    assert.equal(out.app.place?.(), 'account');
    assert.equal(out.turns.word, 'personal');
    out.page.saves = true;
    out.pick('Only on this Mac');
    await until('Home of this Mac', () => out.isAt('home'));
    assert.equal(out.app.place?.(), 'mac');
  });
}
