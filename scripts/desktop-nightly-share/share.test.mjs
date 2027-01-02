import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { watchScreen } from './watch.mjs';

test('a signed Nightly shares its screen by hand, on main alone', async () => {
  const check = await readFile(
    new URL(
      '../../.github/workflows/desktop-nightly-share.yaml',
      import.meta.url
    ),
    'utf8'
  );
  const on = check.split('\non:\n')[1].split('\npermissions:')[0];
  assert.deepEqual(on.match(/^ {2}\w+/gmu), ['  workflow_dispatch']);
  for (const rule of [
    "github.repository == 'tutur3u/platform'",
    "github.ref == 'refs/heads/main'",
    'github.ref_protected',
    "github.actor == 'vhpx'",
    "github.triggering_actor == 'vhpx'",
  ])
    assert.ok(check.includes(rule), rule);
  assert.match(check, /persist-credentials: false/u);
  // Only the step that opens the app has the key.
  assert.deepEqual(check.match(/secrets\.\w+/gu), [
    'secrets.STABLE_CHECK_AGE_KEY',
  ]);
  for (const [command] of check.matchAll(/^ +run: .+\n(?: {10}.*\n)*/gmu))
    assert.doesNotMatch(command, /\$\{\{/u);
  for (const [, reference] of check.matchAll(/uses: (\S+)/gu))
    assert.match(reference, /^actions\/[\w-]+@[0-9a-f]{40}$/u);
  // An app that is not public yet, and its pictures, leave no Mac unlocked.
  assert.deepEqual(check.match(/^ +path: .+$/gmu), [
    '          path: ${{ runner.temp }}/incoming',
    '          path: ${{ runner.temp }}/pictures.age',
  ]);
});

/** A page with one picture element, which tells only of pictures yet to come. */
function samplePage(t) {
  let video = null;
  let colour = [0, 0, 0];
  const names = ['window', 'document', 'OffscreenCanvas'];
  const before = names.map((name) =>
    Object.getOwnPropertyDescriptor(globalThis, name)
  );
  t.after(() =>
    names.forEach((name, at) => {
      delete globalThis[name];
      if (before[at]) Object.defineProperty(globalThis, name, before[at]);
    })
  );
  t.mock.timers.enable({ apis: ['setInterval'] });
  globalThis.window = {};
  globalThis.document = { querySelector: () => video };
  globalThis.OffscreenCanvas = class {
    getContext = () => ({
      drawImage: (from) => {
        colour = from.colour;
      },
      getImageData: (_x, _y, width, height) => ({
        data: Array.from({ length: width * height }, () => [
          ...colour,
          255,
        ]).flat(),
      }),
    });
  };
  watchScreen();
  return {
    seen: () => window.sentPicture.seen(),
    listen: () => t.mock.timers.tick(50),
    share() {
      let tell = null;
      const mine = {
        readyState: 0,
        colour: [0, 0, 0],
        requestVideoFrameCallback: (next) => {
          tell = next;
        },
      };
      video = mine;
      return (next) => {
        mine.colour = next;
        mine.readyState = 2;
        const told = tell;
        tell = null;
        told?.();
      };
    },
  };
}
const TEAL = [50, 190, 200];
const ORANGE = [255, 149, 0];

test('a still window is seen though its only picture came first', (t) => {
  const page = samplePage(t);
  const screen = page.share();
  page.listen();
  screen(ORANGE);
  screen([0, 0, 0]);
  assert.equal(page.seen().heard, 2);

  const still = page.share();
  still(TEAL);
  page.listen();
  const { last, heard, frames } = page.seen();
  assert.deepEqual(last, { bright: 144_000, teal: 144_000, orange: 0 });
  assert.equal(heard, 0);
  assert.equal(frames.length, 2);
});

test('a share without a picture never shows that of the share before', (t) => {
  const page = samplePage(t);
  const first = page.share();
  page.listen();
  first(TEAL);
  assert.equal(page.seen().last.teal, 144_000);

  page.share();
  page.listen();
  assert.equal(page.seen().isThere, true);
  assert.equal(page.seen().last, undefined);
});
