import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import expressions from '../ci/github-expression-test-helper.js';
import { audienceOf } from '../desktop-nightly-gateway/connect.mjs';
import { settingsOf as nightly } from '../desktop-nightly-gateway/build.mjs';
import { BUCKETS, build } from './build.mjs';
import { confirm, mayPublishWith, WORKER } from './client.mjs';
import {
  NIGHTLY,
  NOW,
  ORIGIN,
  setup,
  signedRelease,
} from './gateway.fixture.mjs';
import { write } from './proof.mjs';
import { signingRun } from './signing-run.mjs';
import { takeBack, WITHDRAWAL } from './take-back.mjs';
import { PLACES, placeOf, WORKFLOWS } from './worker.mjs';

const first = signedRelease('1.1.3');
const text = (path) => readFile(new URL(path, import.meta.url), 'utf8');
const offer = await text('../../.github/workflows/desktop-stable-offer.yaml');
const jobOf = (name) =>
  offer.split(`\n  ${name}:\n`)[1].split(/\n {2}(?:[\w-]+:|#.*)\n/u)[0];

const DAY = 86_400_000;
const full = { full_name: 'tutur3u/platform' };
const green = {
  ...{ id: 15, path: '.github/workflows/desktop-stable-promotion.yaml' },
  ...{ repository: full, head_repository: full, head_branch: 'main' },
  ...{ event: 'schedule', run_attempt: 1, conclusion: 'success' },
  created_at: new Date(NOW - DAY).toISOString(),
};
const [tar, sealed] = ['1', '2'].map((one) => one.repeat(64));
const receipt = {
  ...{ app: 'com.tuturuuu.desktop', run: '15', version: '1.1.3' },
  sha256: { release_tar: tar, 'Tuturuuu.release.age': sealed },
};
const find = (
  wanted,
  { run = green, artifacts = [{ id: 7 }], made = receipt } = {}
) =>
  signingRun(
    wanted,
    async (path) => {
      if (path.includes('/artifacts')) return { artifacts };
      return path.includes('/workflows/')
        ? { workflow_runs: run ? [run] : [] }
        : run;
    },
    async () => made,
    NOW
  );

test('only a green first run of the timer is offered', async () => {
  const wanted = { run: '15', version: '1.1.3', tar, sealed };
  const byClock = { id: '', clock: 'true' };
  const byPerson = { id: '15', clock: 'false' };
  assert.deepEqual(await find(byClock), wanted);
  assert.deepEqual(await find(byPerson), wanted);
  // Who names a run is no clock, and the clock names none.
  await assert.rejects(find({ id: '15', clock: 'true' }), /names a run/u);
  await assert.rejects(find({ id: '', clock: 'false' }), /names a run/u);
  await assert.rejects(find({ id: '15', clock: '' }), /Unknown/u);
  for (const change of [
    { path: '.github/workflows/desktop-stable-one-off.yaml' },
    { head_repository: { full_name: 'else/platform' } },
    { head_branch: 'other' },
    { event: 'workflow_dispatch' },
    { run_attempt: 2 },
    { conclusion: 'failure' },
    { conclusion: null },
    { created_at: new Date(NOW - 14 * DAY).toISOString() },
  ])
    for (const who of [byClock, byPerson])
      await assert.rejects(find(who, { run: { ...green, ...change } }));
  for (const change of [
    { app: 'com.tuturuuu.desktop.nightly' },
    { run: '16' },
    { version: '1.1.99' },
    { sha256: { release_tar: tar } },
  ])
    await assert.rejects(find(byClock, { made: { ...receipt, ...change } }));
  // A week without anything new is a good end for the clock alone.
  assert.equal(await find(byClock, { run: null }), null);
  assert.equal(await find(byClock, { artifacts: [] }), null);
  await assert.rejects(find(byPerson, { artifacts: [] }), /made nothing/u);
});

test('the release is opened after the yes, and no job has a key and a sign-in', () => {
  assert.match(jobOf('ask'), /needs: find\n/u);
  assert.match(jobOf('open'), /needs: \[find, ask\]\n/u);
  assert.match(jobOf('publish'), /needs: \[find, open\]\n/u);
  for (const id of ['ask', 'open', 'publish'])
    assert.match(jobOf(id), /^ {4}if: github\.run_attempt == 1\b/mu);
  for (const id of ['ask', 'publish']) {
    assert.match(jobOf(id), /environment: desktop-stable-publish\n/u);
    assert.match(jobOf(id), /id-token: write\n/u);
    assert.doesNotMatch(jobOf(id), /secrets\./u);
  }
  assert.doesNotMatch(jobOf('open'), /: write\b/u);
  assert.deepEqual(offer.match(/secrets\.\w+/gu), [
    'secrets.STABLE_CHECK_AGE_KEY',
  ]);
  const [before] = jobOf('open').split('desktop-stable/nightly-room.mjs now');
  assert.doesNotMatch(before, /secrets\.|download-artifact/u);
  assert.doesNotMatch(offer, /successor-\$|stable-candidate-successor/u);
  assert.doesNotMatch(offer, /continue-on-error|secrets: inherit/u);
  for (const [, reference] of offer.matchAll(/uses: (\S+)/gu))
    assert.match(reference, /^actions\/[\w-]+@[0-9a-f]{40}$/u);
  for (const [command] of offer.matchAll(/^ {8}run: .+$/gmu))
    assert.doesNotMatch(command, /\$\{\{/u);
});

test('anything but a green offer is taken back', () => {
  const [, rule] = /^ {4}if: always\(\) && (.+)$/mu.exec(jobOf('withdraw'));
  for (const publish of ['success', 'failure', 'cancelled', 'skipped'])
    assert.equal(
      expressions.evaluateExpression(rule, {
        needs: { find: { result: 'success' }, publish: { result: publish } },
      }),
      ['failure', 'cancelled'].includes(publish),
      publish
    );
});

test('a withdrawal is asked for until neither list names the version', async () => {
  const back = async (answers) => {
    let starts = 0;
    const send = async (url, { method, body } = {}) => {
      if (method === 'POST') {
        assert.ok(url.endsWith(`/workflows/${WITHDRAWAL}/dispatches`));
        assert.deepEqual(JSON.parse(body).inputs, { version: '1.1.3' });
        starts++;
        return new Response(null, { status: 204 });
      }
      const [feed, latest] = answers.length > 1 ? answers[0] : answers.at(-1);
      if (!url.endsWith('native/releases.json')) {
        if (answers.length > 1) answers.shift();
        return Response.json(latest);
      }
      return Response.json(feed);
    };
    const quiet = { wait: async () => {}, log() {} };
    await takeBack('1.1.3', { token: 'none', send, ...quiet });
    return starts;
  };
  const shows = (feed, latest) => [
    { currentRelease: feed },
    { version: latest },
  ];
  assert.equal(await back([shows('1.1.2', '1.1.2')]), 1);
  assert.equal(
    await back([shows('1.1.2', '1.1.3'), shows('1.1.2', '1.1.2')]),
    1
  );
  for (const answer of [
    shows('1.1.3', '1.1.2'),
    shows('1.1.2', '1.1.3'),
    [{}, { version: '1.1.2' }],
  ])
    await assert.rejects(back([answer]), /MAY STILL BE OFFERED/u);
  await assert.rejects(takeBack('1.1.99', { token: 'none' }), /No version/u);
});

test('the proof passes with a test bucket, twice', async () => {
  const world = await setup({ place: 'test' });
  world.action = 'withdraw';
  const late = {
    ...world.history.releases[0],
    ...{ version: '1.1.27030901', build: 27030901 },
    published: new Date(NOW - DAY).toISOString(),
  };
  world.history.releases.unshift(late);
  const how = { zip: 30, dmg: 20, run: '20', now: () => NOW, log() {} };
  for (const [run, shown] of [
    ['20', '1.1.3'],
    ['21', '1.1.4'],
  ]) {
    const seen = [];
    world.run = run;
    await write(world.call, {
      ...{ ...how, run },
      history: world.history,
      log: (line) => seen.push(line),
    });
    assert.ok(seen.includes('refused: nightly-too-new'));
    assert.ok((await world.state()).withdrawn.includes(shown));
  }
  const real = await setup();
  real.action = 'withdraw';
  await assert.rejects(
    write(real.call, { ...how, history: real.history }),
    /not the test bucket/u
  );
});

test('the Workers of both channels share no name, bucket or token', async () => {
  const names = [];
  for (const [place, bucket] of Object.entries(BUCKETS)) {
    const folder = await mkdtemp(join(tmpdir(), 'stable-build-'));
    try {
      const output = await build(place, join(folder, 'new'));
      const settings = JSON.parse(
        await readFile(
          join(output, 'workers/default/worker.config.json'),
          'utf8'
        )
      );
      const { audience, binding } = PLACES[place];
      assert.equal(settings.name, audience);
      assert.equal(settings.previewUrls, false);
      assert.deepEqual(settings.env, {
        [binding]: { type: 'r2', name: bucket },
      });
      names.push(settings.name, bucket, binding);
      const { default: made } = await import(
        join(output, 'workers/default/bundle', settings.manifest.mainModule)
      );
      const answer = await made.fetch(new Request(ORIGIN), {});
      assert.equal(answer.status, 503);
    } finally {
      await rm(folder, { recursive: true });
    }
  }
  for (const place of ['nightly', 'test']) {
    const { name, env } = nightly(place);
    const [[binding, { name: bucket }]] = Object.entries(env);
    names.push(name, bucket, binding);
  }
  assert.equal(new Set(names).size, names.length);
  assert.equal(placeOf({ STABLE: {}, STABLE_TEST: {} }), null);
  assert.throws(() => audienceOf(WORKER, ORIGIN.replace('stable', 'nightly')));
  assert.ok(!Object.keys(WORKFLOWS).some((name) => /nightly/u.test(name)));
});

test('locks keep what never changes, and leave lists and state free', async () => {
  const { rules } = JSON.parse(await text('./lock.json'));
  const world = await setup();
  await world.release(first);
  for (const key of world.objects.keys())
    assert.equal(
      rules.some(({ enabled, prefix }) => enabled && key.startsWith(prefix)),
      /^(?:fixed|publication-receipts|signed)\//u.test(key),
      key
    );
  for (const { condition } of rules)
    assert.deepEqual(condition, { type: 'Age', maxAgeSeconds: 90 * 86_400 });
  const { rules: cleared } = JSON.parse(await text('./lifecycle.json'));
  assert.deepEqual(
    cleared.map(({ conditions }) => conditions.prefix),
    ['incoming/']
  );
});

test('the public lists and files are read again after an offer', async () => {
  const world = await setup();
  const { receipt: kept } = await world.release(first);
  const { default: worker } = await import('../lumen-packs/desktop.worker.mjs');
  const send = (url) =>
    worker.fetch(new Request(url), { DESKTOP: world.bucket });
  await confirm(kept, send);
  const [key] = world.fixed();
  world.store(key, Buffer.alloc(first.made.dmg.size, 'x'));
  await assert.rejects(confirm(kept, send), /Another file/u);
  await world.withdraw('1.1.3');
  await assert.rejects(confirm(kept, send), /another one/u);
});

test('the job asks main itself whether publishing goes on', async () => {
  const may = (answer) =>
    mayPublishWith({ GITHUB_TOKEN: 'none' }, async () => answer)();
  await may(Response.json({ stop: false, blocked: [NIGHTLY] }));
  for (const answer of [
    Response.json({ stop: true }),
    Response.json({}),
    new Response(null, { status: 404 }),
  ])
    await assert.rejects(may(answer));
});
