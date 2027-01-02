import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readFile, rm, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import expressions from '../ci/github-expression-test-helper.js';
import { build, settingsOf } from './build.mjs';
import { confirm } from './client.mjs';
import { audienceOf, switchFrom } from './connect.mjs';
import { ORIGIN, setup, signedBuild } from './gateway.fixture.mjs';
import { shownOf, write } from './proof.mjs';
import { PROOF } from './publication.mjs';
import { PLACES, placeOf } from './worker.mjs';

const NAME = 'tuturuuu-desktop-nightly-publish';
const first = signedBuild('27020201');
const quiet = { zip: 30, dmg: 20, run: '20', log() {} };

test('the proof passes with a test bucket, twice on one day', async () => {
  const world = await setup({ place: 'test' });
  world.action = 'withdraw';
  const now = () => world.now;
  await write(world.call, { ...quiet, now });
  await write(world.call, { ...quiet, now });
  assert.equal(world.publication().history.releases.length, 2);
});

test('the timer pauses an offer that the proof leaves, and the next one brings it back', async () => {
  const world = await setup({ place: 'test' });
  world.action = 'withdraw';
  const now = () => world.now;
  const shown = async () => shownOf(await world.state());
  await write(world.call, { ...quiet, now, leave: true });
  const { version } = world.publication().latest;
  const until = new Date(world.now + PROOF).toISOString();
  const waits = [
    `offered: ${version}`,
    `waits for a yes: ${version} until ${until}`,
    'paused: nothing',
    'withdrawn last: nothing',
  ];
  assert.deepEqual(await shown(), waits);
  world.now += PROOF - 1;
  await world.timer();
  assert.deepEqual(await shown(), waits);
  world.now += 1;
  await world.timer();
  assert.deepEqual(await shown(), [
    'offered: nothing',
    `waits for a yes: ${version} until ${until}`,
    `paused: ${until}`,
    'withdrawn last: nothing',
  ]);
  const said = [];
  const log = (line) => said.push(line);
  await write(world.call, { ...quiet, now, log });
  assert.deepEqual(said.slice(0, 2), [
    'refused: paused',
    'a paused offer came back',
  ]);
  const { releases } = world.publication().history;
  assert.equal(releases.length, 2);
  assert.ok(releases.every(({ withdrawn, paused }) => withdrawn && !paused));
});

test('the real gateway does not let the same workflow try anything', async () => {
  const world = await setup();
  world.action = 'withdraw';
  await assert.rejects(write(world.call, quiet), /not the test bucket/u);
  const answer = await world.ask(
    'POST',
    `/record/${first.version}`,
    first.made
  );
  assert.equal(answer.status, 403);
});

test('a token goes to our own Worker alone, and names which one', () => {
  assert.equal(audienceOf(NAME, ORIGIN), NAME);
  const test = ORIGIN.replace(NAME, `${NAME}-test`);
  assert.equal(audienceOf(NAME, test), `${NAME}-test`);
  for (const origin of [
    'https://example.com',
    `${ORIGIN}.example.com`,
    `${ORIGIN}/path`,
    ORIGIN.replace('https', 'http'),
    ORIGIN.replace(NAME, 'tuturuuu-desktop-stable-publish'),
    '',
    undefined,
  ])
    assert.throws(() => audienceOf(NAME, origin), /address of the gateway/u);
});

test('each Worker has one bucket, one name and a bundle that loads', async () => {
  for (const [place, binding, bucket] of [
    ['nightly', 'NIGHTLY', 'tuturuuu-desktop-nightly'],
    ['test', 'NIGHTLY_TEST', 'tuturuuu-desktop-nightly-test'],
  ]) {
    const settings = settingsOf(place);
    assert.deepEqual(settings.env, { [binding]: { type: 'r2', name: bucket } });
    assert.equal(settings.name, PLACES[place].audience);
    assert.equal(settings.previewUrls, false);
    const folder = await mkdtemp(join(tmpdir(), 'nightly-build-'));
    try {
      const output = await build(place, join(folder, 'new'));
      const main = join(
        output,
        'workers/default/bundle',
        settings.manifest.mainModule
      );
      const { default: made } = await import(main);
      const answer = await made.fetch(new Request(ORIGIN), {});
      assert.equal(answer.status, 503);
    } finally {
      await rm(folder, { recursive: true });
    }
  }
  assert.throws(() => settingsOf('stable'));
  assert.equal(placeOf({ NIGHTLY: {}, NIGHTLY_TEST: {} }), null);
  assert.equal(placeOf({ STABLE: {} }), null);
});

test('the lock keeps all that never changes, and uploads are cleared', async () => {
  const read = async (name) =>
    JSON.parse(await readFile(new URL(name, import.meta.url), 'utf8')).rules;
  const locks = await read('./lock.json');
  const [cleared, ...more] = await read('./lifecycle.json');
  const world = await setup();
  await world.release(first);
  for (const key of world.objects.keys())
    assert.equal(
      locks.some(({ enabled, prefix }) => enabled && key.startsWith(prefix)),
      !/^(?:current|incoming)\//u.test(key),
      key
    );
  for (const { prefix, condition } of locks) {
    assert.match(prefix, /^[a-z-]+\/$/u);
    assert.deepEqual(condition, { type: 'Age', maxAgeSeconds: 90 * 86_400 });
  }
  assert.equal(more.length, 0);
  assert.equal(cleared.conditions.prefix, 'incoming/');
  for (const name of [
    'deleteObjectsTransition',
    'abortMultipartUploadsTransition',
  ])
    assert.equal(cleared[name].condition.maxAge, 86_400);
});

test('what is public after an offer is read again, files included', async () => {
  const world = await setup();
  await world.release(first);
  const send = async (url) =>
    world.shown(String(url).split('/desktop/nightly/')[1]);
  await confirm(first.version, send);
  await assert.rejects(confirm('1.1.27020202', send), /another version/u);
  const key = world.fixed().find((name) => name.endsWith('.dmg'));
  world.store(key, Buffer.alloc(first.made.dmg.size, 'x'));
  await assert.rejects(confirm(first.version, send), /Another file/u);
});

test('the switch on main has to say that publishing goes on', async () => {
  const path = 'scripts/desktop-nightly-release/stop.json';
  const read = (response) =>
    switchFrom(path, { GITHUB_TOKEN: 'none' }, async (url) => {
      assert.ok(url.endsWith(`/contents/${path}?ref=main`));
      return response;
    })();
  await read(Response.json({ stop: false }));
  for (const response of [
    Response.json({ stop: true }),
    Response.json({}),
    Response.json({ stop: false, other: 1 }),
    new Response('no'),
    new Response(null, { status: 404 }),
  ])
    await assert.rejects(read(response));
});

test('a stop that fails does not keep the same run from withdrawing', () => {
  const text = readFileSync(
    new URL(
      '../../.github/workflows/desktop-nightly-withdraw.yaml',
      import.meta.url
    ),
    'utf8'
  );
  const [, step] = text.split('- name: Withdraw this version\n');
  const [, when] = /if: \$\{\{ !cancelled\(\) && (.+) \}\}\n/u.exec(
    step.split('- uses:')[0]
  );
  const runs = (version, stop, proof = 'none') =>
    Boolean(
      expressions.evaluateExpression(when, { inputs: { version, stop, proof } })
    );
  assert.equal(runs('1.1.27020201', true), true);
  assert.equal(runs('1.1.27020201', false), true);
  assert.equal(runs('', true), false);
  assert.equal(runs('1.1.27020201', false, 'write'), false);
});
