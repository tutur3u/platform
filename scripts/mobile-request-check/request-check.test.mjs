import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import {
  PROTECTION,
  removedProtection,
  withoutProtection,
} from './remove-protection.mjs';
import { judge, startStandIn, textsOf } from './stand-in.mjs';
import { conclude, EXPECTED } from './verdict.mjs';

const { readWorkflow } = createRequire(import.meta.url)(
  '../ci/workflow-yaml-test-helper'
);
const APP = 'apps/mobile-react-native';
const LISTS = '/api/v1/workspaces';
const CACHE_FILE = 'cache/answers';

/**
 * Plays the app against the real stand-in; `cache` answers by address only.
 * `shared` is a cache for unprotected requests: iPhone has one, Android none.
 */
async function play(
  platform,
  { cached = false, follow = false, shared = platform === 'ios' } = {}
) {
  const server = await startStandIn({ port: 0 });
  const cache = new Map();
  const get = async (path, account, { useCache, redirect }) => {
    if (useCache && cache.has(path)) return cache.get(path);
    const response = await fetch(`http://127.0.0.1:${server.port}${path}`, {
      headers: { Authorization: `Bearer ${account}` },
      redirect,
    });
    assert.equal(
      response.headers.get('cache-control'),
      'private, max-age=60, stale-while-revalidate=30'
    );
    assert.equal(response.headers.get('vary'), null);
    const body = await response.text();
    if (useCache) cache.set(path, body);
    return body;
  };
  const app = {
    useCache: cached,
    redirect: follow ? 'follow' : 'error',
  };
  const plain = { useCache: shared, redirect: 'follow' };
  const list = async (account) =>
    JSON.parse(await get(LISTS, account, app))[0].name;
  const report = {
    lists: [await list('account-a'), await list('account-b')],
    redirect: await get('/redirect', 'account-a', app).then(
      () => 'answered',
      () => 'OfflineError'
    ),
    control: [
      await get('/control', 'account-a', plain),
      await get('/control', 'account-b', plain),
    ],
    afterControl: await get('/control', 'account-b', app),
    controlRedirect: await get('/control-redirect', 'account-a', plain).then(
      () => 'answered'
    ),
  };
  await fetch(`http://127.0.0.1:${server.port}/report`, {
    method: 'POST',
    body: JSON.stringify(report),
  });
  assert.deepEqual(await server.report, report);
  await server.stop();
  const { protectedTexts, controlText } = textsOf(server.log);
  const stored = [...cache.values()].join();
  const found = Object.fromEntries(
    [...protectedTexts, controlText].map((text) => [
      text,
      stored.includes(text) ? [CACHE_FILE] : [],
    ])
  );
  const file = 'cache/http-cache/planted';
  return {
    platform,
    log: server.log,
    report,
    found,
    planted: platform === 'android' ? { file, found: [file] } : undefined,
  };
}

const ALL = { cached: true, follow: true, shared: true };
const REMOVED = ['app.config.ts: a plugin'];
const COMMIT = '0123456789abcdef0123456789abcdef01234567';
const PASSES = { problems: [], unproven: [], failed: [] };

test('on both phones a protected app passes, and each fault is named', async () => {
  for (const platform of ['android', 'ios']) {
    const good = await play(platform);
    assert.deepEqual(
      good.log.map(({ path, account }) => `${path} ${account}`),
      [
        `${LISTS} account-a`,
        `${LISTS} account-b`,
        '/redirect account-a',
        '/control account-a',
        // On iPhone the cache answers this one, so the server never sees it.
        ...(platform === 'android' ? ['/control account-b'] : []),
        '/control account-b',
        '/control-redirect account-a',
        '/control-target account-a',
      ]
    );
    assert.deepEqual(judge(good), PASSES);

    const cached = judge(
      await play(platform, { cached: true, shared: true })
    ).failed;
    for (const name of ['two-accounts', 'own-list', 'already-cached'])
      assert(cached.includes(name), name);
    assert.deepEqual(judge(await play(platform, { follow: true })).failed, [
      'redirect',
    ]);

    const [text] = textsOf(good.log).protectedTexts;
    const stored = { ...good.found, [text]: ['cache/http-cache/1.1'] };
    assert.deepEqual(judge({ ...good, found: stored }).problems, [
      'An answer stayed on the phone in cache/http-cache/1.1 [answer-on-phone]',
    ]);
    const swapped = structuredClone(good);
    swapped.report.lists.reverse();
    assert.deepEqual(judge(swapped).failed, ['own-list']);
    // The server's own record counts, not only what the app reports.
    const target = {
      path: '/redirect-target',
      account: 'account-a',
      text: 'x',
    };
    assert.deepEqual(judge({ ...good, log: [...good.log, target] }).failed, [
      'redirect',
    ]);
    const old = structuredClone(good);
    old.report.afterControl = old.report.control[0];
    assert.deepEqual(judge(old).failed, ['already-cached']);
    // An older text is no fresh answer, even when the server's record has it.
    for (const text of good.report.control) {
      const repeated = structuredClone(good);
      repeated.log.findLast(({ path }) => path === '/control').text = text;
      repeated.report.afterControl = text;
      assert(judge(repeated).failed.includes('already-cached'));
    }
    const refused = structuredClone(good);
    refused.report.controlRedirect = 'TypeError';
    assert.match(judge(refused).unproven[0], /follow its redirect/);
    for (const report of [undefined, { problem: 'No answer' }, {}])
      assert.notEqual(judge({ ...good, report }).problems.length, 0);
  }
});

test('on Android a cache that comes back is a fault', async () => {
  const back = judge(await play('android', { shared: true }));
  assert.deepEqual(back.failed, ['shared-cache', 'control-on-phone']);
  assert.equal(back.problems.length, 2);

  const good = await play('android');
  // Stored but not used, or used but not stored, is one as well.
  const { controlText } = textsOf(good.log);
  const stored = { ...good.found, [controlText]: [CACHE_FILE] };
  assert.deepEqual(judge({ ...good, found: stored }).failed, [
    'control-on-phone',
  ]);
  const used = structuredClone(good);
  used.report.control[1] = used.report.control[0];
  assert.deepEqual(judge(used).failed, ['shared-cache']);

  // The server has to count both requests, each with its own answer.
  const [, second] = good.log.filter(({ path }) => path === '/control');
  const once = good.log.filter((entry) => entry !== second);
  const swapped = structuredClone(good);
  swapped.report.control.reverse();
  for (const run of [{ ...good, log: once }, swapped]) {
    const { failed, problems } = judge(run);
    assert.deepEqual(failed, ['control-request']);
    assert.match(problems[0], /did not count two unprotected requests/);
  }
});

test('a search that misses the planted text proves nothing', async () => {
  const good = await play('android');
  const { file } = good.planted;
  for (const planted of [
    undefined,
    { file, found: [] },
    { file, found: ['x'] },
  ]) {
    const { problems, unproven } = judge({ ...good, planted });
    assert.deepEqual(problems, []);
    assert.match(unproven[0], /did not find the text planted/);
  }
});

test('an iPhone run that shows no caching proves nothing and fails', async () => {
  const good = await play('ios');
  const { controlText } = textsOf(good.log);
  assert.match(
    judge({ ...good, found: { ...good.found, [controlText]: [] } }).unproven[0],
    /search did not find/
  );
  const fresh = structuredClone(good);
  fresh.report.control[1] = 'answer-other';
  assert.match(judge(fresh).unproven[0], /shared cache answering/);
});

test('only the exact failure without protection counts as expected', async () => {
  for (const platform of ['android', 'ios']) {
    const good = judge(await play(platform));
    const bare = judge(await play(platform, ALL));
    assert.deepEqual(bare.failed.toSorted(), EXPECTED[platform].toSorted());
    assert.deepEqual(bare.unproven, []);
    const says = (judged, removed = REMOVED) =>
      conclude({ platform, commit: COMMIT, removed, judged });

    const expected = says(bare);
    assert.equal(expected.failed, true);
    assert.match(expected.summary, /: failed as expected\n/);
    assert(
      expected.summary.includes(
        `- Fails as expected: ${EXPECTED[platform].join(', ')}\n`
      )
    );
    assert.match(expected.summary, /- Removed: `app\.config\.ts: a plugin`/);

    const without = (name) => ({
      ...bare,
      failed: bare.failed.filter((other) => other !== name),
    });
    const others = [
      ...EXPECTED[platform].map((name) => [
        without(name),
        `Did not fail: ${name}`,
      ]),
      [
        { ...bare, failed: [...bare.failed, 'search'] },
        'Failed as well: search',
      ],
      [good, 'Did not fail: two-accounts'],
      [
        judge({
          platform,
          log: [],
          report: { problem: 'No answer' },
          found: {},
        }),
        'did not finish',
      ],
    ];
    for (const [judged, text] of others) {
      const { failed, summary } = says(judged);
      assert.equal(failed, true);
      assert(summary.includes(`- Commit: ${COMMIT}\n`), summary);
      assert(summary.includes(text), summary);
      assert.doesNotMatch(summary, /as expected/i);
    }

    assert.equal(says(good, []).failed, false);
    assert.match(says(good, []).summary, /: passed\n/);
    assert(says(good, []).summary.includes(`- Commit: ${COMMIT}\n`));
    // With its protection the same failure is never expected.
    assert.equal(says(bare, []).failed, true);
    assert.doesNotMatch(says(bare, []).summary, /as expected/i);
  }
});

test('the protection can be removed from the sources as they are', () => {
  for (const file of new Set(PROTECTION.map(([name]) => name))) {
    const source = readFileSync(`${APP}/${file}`, 'utf8');
    const changed = withoutProtection(file, source);
    assert.notEqual(changed, source);
    assert.throws(() => withoutProtection(file, changed), /no longer protects/);
  }
  const read = (file) => readFileSync(`${APP}/${file}`, 'utf8');
  const bare = (file) => withoutProtection(file, read(file));
  assert.deepEqual(removedProtection(read), []);
  const removed = removedProtection(bare).join('\n');
  assert.equal(removed.split('\n').length, PROTECTION.length);
  for (const name of [
    'Cache-Control',
    "redirect: 'error'",
    'with-uncached-requests',
    'with-requests-sent-once',
  ])
    assert(removed.includes(name), name);
  assert.throws(
    () =>
      removedProtection((file) =>
        file === 'app.config.ts' ? bare(file) : read(file)
      ),
    /Only a part/
  );
});

test('the workflow starts by hand only and has nothing to leak', () => {
  const workflow = readWorkflow('mobile-request-check.yaml', { raw: true });
  assert.deepEqual(Object.keys(workflow.on), ['workflow_dispatch']);
  assert.deepEqual(workflow.permissions, { contents: 'read' });
  const text = JSON.stringify(workflow);
  assert.doesNotMatch(
    text,
    /secrets[.[]|"environment"|upload-artifact|id-token|continue-on-error|https?:/
  );
  assert.deepEqual(Object.keys(workflow.jobs), ['android', 'ios']);
  for (const [id, job] of Object.entries(workflow.jobs)) {
    assert.equal(job.permissions, undefined);
    assert.match(
      job.steps.at(-1).run,
      new RegExp(`request-check/run\\.mjs ${id} `)
    );
    const removal = job.steps.find((step) =>
      step.run?.includes('remove-protection.mjs')
    );
    assert.equal(removal.if, 'inputs.without_protection');
  }
});

test('nothing that builds for a store can choose the check', () => {
  const entry = readFileSync(`${APP}/index.request-check.tsx`, 'utf8');
  assert.match(entry, /console\.log\('TUTURUUU_REQUEST_CHECK_V1'\)/);
  for (const name of readdirSync(`${APP}/distribution`))
    if (name !== 'check-bundle.js')
      assert.doesNotMatch(
        readFileSync(`${APP}/distribution/${name}`, 'utf8'),
        /request-check/,
        name
      );
  for (const name of readdirSync('.github/workflows'))
    if (name !== 'mobile-request-check.yaml')
      assert.doesNotMatch(
        readFileSync(`.github/workflows/${name}`, 'utf8'),
        /index\.request-check|request-check\/build\.sh|remove-protection/,
        name
      );
  // This list names the stand-in only so that a change to it stops an upload.
  const stopList = 'scripts/mobile-deployment/rn-timer/paths.mjs';
  const listed = "  'scripts/mobile-request-check/stand-in.mjs',\n";
  for (const entry of readdirSync('scripts/mobile-deployment', {
    recursive: true,
    withFileTypes: true,
  })) {
    if (entry.isDirectory()) continue;
    const file = `${entry.parentPath}/${entry.name}`;
    const text = readFileSync(file, 'utf8');
    assert.doesNotMatch(
      file === stopList ? text.replace(listed, '') : text,
      /request-check|remove-protection/,
      file
    );
  }
  for (const name of ['index.tsx', 'index.preview.tsx'])
    assert.doesNotMatch(
      readFileSync(`${APP}/${name}`, 'utf8'),
      /request-check/
    );
  for (const [command, ...args] of [
    ['bash', 'build.sh', 'ios', '/nonexistent'],
    ['node', 'remove-protection.mjs'],
  ]) {
    args[0] = `../../scripts/mobile-request-check/${args[0]}`;
    const elsewhere = spawnSync(command, args, {
      cwd: APP,
      encoding: 'utf8',
      env: { PATH: process.env.PATH },
    });
    assert.equal(elsewhere.status, 1);
    assert.match(elsewhere.stderr, /only on GitHub/);
  }
});
