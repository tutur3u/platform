import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { evaluateExpression } from './github-expression-test-helper.js';
import { readWorkflow } from './workflow-yaml-test-helper.js';

const sha = 'b'.repeat(40);
const renderer = readWorkflow('cms-renderer-cloudflare.yaml', { raw: true });
const publisher = readWorkflow('satellite-workers-production.yaml', {
  raw: true,
});

function plan(t, app) {
  const runnerTemp = mkdtempSync(join(tmpdir(), 'satellite-cms-renderer-'));
  t.after(() => rmSync(runnerTemp, { recursive: true, force: true }));
  const output = join(runnerTemp, 'output');
  // Only an all-app round may reach the production ref read. Keep it offline.
  const fixture = `
    globalThis.fetch = async (url) => {
      console.error('ref read:', url);
      if (url !== 'https://api.github.com/repos/tutur3u/platform/git/ref/heads/production')
        return new Response(null, {status: 404});
      return Response.json({ref: process.env.GITHUB_REF, object: {sha: process.env.GITHUB_SHA}});
    };
  `;
  const result = spawnSync(
    process.execPath,
    [
      '--import',
      `data:text/javascript,${encodeURIComponent(fixture)}`,
      'scripts/ci/satellite-workers-production.mjs',
      'plan',
    ],
    {
      cwd: fileURLToPath(new URL('../..', import.meta.url)),
      encoding: 'utf8',
      timeout: 30_000,
      env: {
        PATH: process.env.PATH,
        APP: app,
        GITHUB_EVENT_NAME: 'workflow_dispatch',
        GITHUB_REPOSITORY: 'tutur3u/platform',
        GITHUB_REF: 'refs/heads/production',
        GITHUB_SHA: sha,
        EXPECTED_SHA: sha,
        GITHUB_TOKEN: 'fixture',
        RUNNER_TEMP: runnerTemp,
        GITHUB_OUTPUT: output,
        HTTPS_PROXY: 'http://127.0.0.1:9',
        HTTP_PROXY: 'http://127.0.0.1:9',
      },
    }
  );
  assert.ifError(result.error);
  return { result, runnerTemp, output };
}

test('the renderer plan refuses before any ref read or build output', (t) => {
  const { result, runnerTemp } = plan(t, 'cms-renderer');
  assert.notEqual(result.status, 0);
  assert.match(
    result.stderr,
    /cms-renderer is held by the production publication policy: held: CMS renderer satellite publication waits/
  );
  assert.doesNotMatch(result.stderr, /ref read:/);
  assert.deepEqual(readdirSync(runnerTemp), []);
});

test('the all-app plan omits the held renderer from builds and publication', (t) => {
  const { result, output } = plan(t, 'all');
  assert.equal(result.status, 0, result.stderr);
  const values = Object.fromEntries(
    readFileSync(output, 'utf8')
      .trim()
      .split('\n')
      .map((line) => line.split('='))
  );
  const apps = JSON.parse(values.apps);
  assert.ok(apps.includes('cms'));
  assert.ok(!apps.includes('cms-renderer'));
  assert.deepEqual(
    JSON.parse(values.matrix).map(({ app }) => app),
    apps
  );
});

test('PRs seal staging only and satellite releases also seal production', () => {
  const profile = renderer.jobs.artifact.strategy.matrix.profile;
  assert.deepEqual(
    evaluateExpression(profile, {
      github: { event_name: 'pull_request', ref: 'refs/pull/1/merge' },
    }),
    ['staging']
  );
  for (const ref of [
    'refs/heads/main',
    'refs/heads/production',
    `refs/tags/release/cms-renderer/${sha.slice(0, 12)}`,
  ]) {
    const github = { event_name: 'workflow_dispatch', ref };
    assert.deepEqual(
      evaluateExpression(profile, { github }),
      ['staging', 'production'],
      ref
    );
  }
});

test('the reusable renderer build has its own concurrency group', () => {
  const github = {
    event_name: 'workflow_dispatch',
    workflow: 'Satellite Workers Production',
    ref: 'refs/heads/production',
    run_id: 123,
    run_attempt: 1,
    sha,
  };
  assert.match(
    evaluateExpression(renderer.concurrency.group, { github }),
    /^cms-renderer-cloudflare-/
  );
});

test('publish waits for the renderer build with only contents read access', () => {
  const build = publisher.jobs['build-cms-renderer'];
  assert.equal(build.uses, './.github/workflows/cms-renderer-cloudflare.yaml');
  assert.deepEqual(build.permissions, { contents: 'read' });
  assert.ok(publisher.jobs.publish.needs.includes('build-cms-renderer'));
});

test('the renderer hold marker identifies both the exemption and fleet owner', async () => {
  const { productionPublicationExemptions } =
    await import('../../tuturuuu.ci.ts');
  const { PRODUCTION_FLEET } = await import('./production-fleet.mjs');
  const marker = 'cms-renderer-publish-held';
  const fleet = PRODUCTION_FLEET['cms-renderer'];
  assert.equal(fleet.class, 'held');
  assert.ok(fleet.owner.includes(marker));
  assert.ok(
    productionPublicationExemptions['cms-renderer'].reason.includes(marker)
  );
});

test('the renderer policy holds before interpreting any current or former exemption label', async () => {
  const { productionPublicationHold } =
    await import('./production-publication-policy.ts');
  const workflow = 'cms-renderer-cloudflare.yaml';
  const hold = productionPublicationHold(workflow);
  assert.match(hold, /^held: CMS renderer satellite publication waits/);
  // A former label cannot grant admission. The policy must win without
  // even reading the exemption, regardless of the string it contains.
  const unreadable = {
    get reason() {
      throw new Error('the source hold must precede the exemption label');
    },
  };
  for (const exemptions of [
    {},
    { 'cms-renderer': unreadable },
    { 'cms-renderer': { reason: 'cms-renderer-publish-held' } },
    { 'cms-renderer': { reason: 'unknown' } },
    { 'cms-renderer': { reason: null } },
  ]) {
    for (const automatic of [false, true]) {
      assert.equal(
        productionPublicationHold(workflow, { automatic, exemptions }),
        hold
      );
    }
  }
});
