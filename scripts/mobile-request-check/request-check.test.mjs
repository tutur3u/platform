import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { PROTECTION, withoutProtection } from './remove-protection.mjs';
import { judge, startStandIn, textsOf } from './stand-in.mjs';

const { readWorkflow } = createRequire(import.meta.url)(
  '../ci/workflow-yaml-test-helper'
);
const APP = 'apps/mobile-react-native';
const LISTS = '/api/v1/workspaces';

/** Plays the app against the real stand-in; `cache` answers by address only. */
async function play({ cached = false, follow = false } = {}) {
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
  const plain = { useCache: true, redirect: 'follow' };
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
  const found = {
    ...Object.fromEntries(protectedTexts.map((text) => [text, []])),
    [controlText]: ['Caches/Cache.db'],
  };
  return { log: server.log, report, found };
}

test('a protected app passes, and each missing protection is named', async () => {
  const good = await play();
  // The unprotected request for the second account never reaches the server.
  assert.deepEqual(
    good.log.map(({ path, account }) => `${path} ${account}`),
    [
      `${LISTS} account-a`,
      `${LISTS} account-b`,
      '/redirect account-a',
      '/control account-a',
      '/control account-b',
      '/control-redirect account-a',
      '/control-target account-a',
    ]
  );
  assert.deepEqual(judge(good), { problems: [], unproven: [] });

  const shared = judge(await play({ cached: true })).problems.join('\n');
  assert.match(shared, /Both accounts must reach the server/);
  assert.match(shared, /did not get its own list/);
  assert.match(shared, /already held/);
  assert.match(
    judge(await play({ follow: true })).problems.join('\n'),
    /redirect was followed/
  );

  const [text] = textsOf(good.log).protectedTexts;
  const stored = { ...good.found, [text]: ['cache/http-cache/1.1'] };
  assert.deepEqual(judge({ ...good, found: stored }).problems, [
    'An answer stayed on the phone in cache/http-cache/1.1',
  ]);
  const swapped = structuredClone(good);
  swapped.report.lists.reverse();
  assert.match(judge(swapped).problems.join(), /its own list/);
  // The server's own record counts, not only what the app reports.
  const target = { path: '/redirect-target', account: 'account-a', text: 'x' };
  assert.match(
    judge({ ...good, log: [...good.log, target] }).problems.join(),
    /redirect was followed/
  );
  const old = structuredClone(good);
  old.report.afterControl = old.report.control[0];
  assert.match(judge(old).problems.join(), /already held/);
});

test('an app without any protection fails, and the run still counts', async () => {
  const run = await play({ cached: true, follow: true });
  assert.deepEqual(
    run.log
      .filter(({ path }) => path === '/control')
      .map(({ account }) => account),
    ['account-a']
  );
  const { problems, unproven } = judge(run);
  assert.match(problems.join(), /Both accounts must reach the server/);
  assert.match(problems.join(), /redirect was followed/);
  assert.deepEqual(unproven, []);
});

test('a run that shows no caching proves nothing and fails', async () => {
  const good = await play();
  const { controlText } = textsOf(good.log);
  assert.match(
    judge({ ...good, found: { ...good.found, [controlText]: [] } }).unproven[0],
    /search did not find/
  );
  const fresh = structuredClone(good);
  fresh.report.control[1] = 'answer-other';
  assert.match(judge(fresh).unproven[0], /shared cache answering/);
  const refused = structuredClone(good);
  refused.report.controlRedirect = 'TypeError';
  assert.match(judge(refused).unproven[0], /follow its redirect/);
  for (const report of [undefined, { problem: 'The app sent no report' }, {}])
    assert.notEqual(judge({ ...good, report }).problems.length, 0);
});

test('the protection can be removed from the sources as they are', () => {
  for (const file of new Set(PROTECTION.map(([name]) => name))) {
    const source = readFileSync(`${APP}/${file}`, 'utf8');
    const changed = withoutProtection(file, source);
    assert.notEqual(changed, source);
    assert.throws(() => withoutProtection(file, changed), /no longer protects/);
  }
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
        /index\.request-check|request-check\/build\.sh/,
        name
      );
  for (const name of ['index.tsx', 'index.preview.tsx'])
    assert.doesNotMatch(
      readFileSync(`${APP}/${name}`, 'utf8'),
      /request-check/
    );
  const elsewhere = spawnSync(
    'bash',
    ['../../scripts/mobile-request-check/build.sh', 'ios', '/nonexistent'],
    { cwd: APP, encoding: 'utf8', env: { PATH: process.env.PATH } }
  );
  assert.equal(elsewhere.status, 1);
  assert.match(elsewhere.stderr, /only on GitHub/);
});
