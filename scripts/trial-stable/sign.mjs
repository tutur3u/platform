// Usage: sign.mjs APP DUMP. The app that `app.mjs` made has to sign in on our
// website, from its first page and later from its bar. Nobody signs in here: a
// part ends when the website's page with its field is there. The log says the
// host and the path of that page only.
import { spawnSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import {
  assertFresh,
  assertNoPrompt,
  newKeychain,
  note,
  PATHS,
  picture,
  run,
  until,
} from '../desktop-canary/signed-use/mac.mjs';
import {
  addTask,
  assertStopped,
  need,
  NEWER,
  openNew,
  TARGET,
} from '../desktop-stable/made-up.mjs';

const [app, dump] = process.argv.slice(2);
console.log(`APP ${process.env.APP_COMMIT}`);
mkdirSync(PATHS.shown, { recursive: true });
const PLACE = 'tuturuuu.com/login';
let started;

async function part(name, action) {
  try {
    console.log(`OK   ${name}: ${(await action()) ?? ''}`);
    picture(name.replace(/[^a-z0-9]+/giu, '-'));
    assertNoPrompt();
  } catch (error) {
    note(`${name}: ${error?.stack ?? error}`);
    console.log(`MISS ${name}: ${error?.message ?? error}`);
    picture('red');
    process.exit(1);
  }
}
/**
 * The pages from the internet in the window, and if one has a field. What such a
 * page holds itself, as the website's check for people, is a part of it.
 */
function pages() {
  const { stdout } = spawnSync(dump, [String(started.pid)], {
    encoding: 'utf8',
    timeout: 60_000,
  });
  writeFileSync(join(PATHS.shown, 'last-page.txt'), stdout ?? '');
  const lines = (stdout ?? '').split('\n');
  let within = Number.POSITIVE_INFINITY;
  const from = lines.flatMap((line, at) => {
    const depth = line.search(/\S/u);
    if (depth >= 0 && depth <= within) within = Number.POSITIVE_INFINITY;
    const address = /^ *AXWebArea.* URL=(https:\S+)/u.exec(line)?.[1];
    if (!address || depth > within) return [];
    within = depth;
    const { host, pathname } = new URL(address);
    const after = lines.slice(at + 1);
    const end = after.findIndex((next) => next && next.search(/\S/u) <= depth);
    const inside = after.slice(0, end < 0 ? undefined : end);
    const hasField = inside.some((next) => /^ *AXTextField/u.test(next));
    return [{ place: `${host}${pathname}`, hasField }];
  });
  return from;
}
async function onWebsite() {
  let last = [];
  const isThere = await until(90, () => {
    last = pages();
    return last.some(({ place, hasField }) => place === PLACE && hasField);
  });
  // Its words can be read before anything of it is drawn. The picture that
  // follows has to show the page, and it has to be there still.
  await sleep(10_000);
  last = pages();
  const said = last.map(({ place, hasField }) => `${place} ${hasField}`);
  const stays = last.some(({ place, hasField }) => place === PLACE && hasField);
  need(isThere && stays, `The website's sign-in is not there: ${said.join(', ')}`);
  need(last.length === 1, `Another page is there too: ${said.join(', ')}`);
  return said.join();
}
const press = (...words) =>
  need(started.hands(...words), `could not ${words.join(' ')}`);
const quit = async () => {
  await started.quit();
  await assertStopped('Something still runs');
};

await part('the first start opens no website', async () => {
  assertFresh(TARGET);
  newKeychain();
  run('ditto', app, TARGET.app);
  started = await openNew();
  need(started.shows('^Start on this Mac$', 60), 'The first page did not come');
  need(pages().length === 0, 'A website is open before a click');
});
await part('the first page signs in on the website', async () => {
  // The heading above it has the same words and is smaller than the button.
  press('at', '^Sign in$', '160', '23');
  return onWebsite();
});
await part('quit there', quit);
await part('a start with a task', async () => {
  rmSync(TARGET.data, { force: true, recursive: true });
  started = await openNew();
  await started.firstPage();
  await addTask(started, 'Buy rice', NEWER);
  need(pages().length === 0, 'A website is open before a click');
});
await part('the bar signs in on the website', async () => {
  const isNarrow = started.hands('press', '^Sign in$', 'bar');
  if (!isNarrow) press('click', '^Sign in$');
  return onWebsite();
});
await part('the end', quit);
console.log('PASS sign');
process.exit(0);
