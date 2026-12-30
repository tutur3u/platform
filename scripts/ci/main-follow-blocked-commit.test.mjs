import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { productionPublicationExemptions } from '../../tuturuuu.ci.ts';
import { ENROLLED } from './main-follow-hourly.mjs';

const MAIN = 'c'.repeat(40);
const LIVE = 'a'.repeat(40);
const BLOCKED = 'b'.repeat(40);
const workflow = readFileSync(
  new URL('../../.github/workflows/main-follow-driver.yaml', import.meta.url),
  'utf8'
);
const probe = workflow
  .slice(workflow.indexOf('  check-due:'))
  .match(/<<'NODE'\n([\s\S]*?)\n\s*NODE\n/u)[1];

// Answers the first reads, has no live version of any app and refuses every
// write, so the messages show which apps the run asked for.
const network = `data:text/javascript,${encodeURIComponent(`
  globalThis.fetch = async (url, init = {}) => {
    const { hostname, pathname } = new URL(url);
    if ((init.method ?? 'GET') !== 'GET') throw new Error('WRITE ' + pathname);
    if (hostname === 'oidc.test') return Response.json({ value: 'token' });
    if (pathname === '/v1/main-follow/state')
      return new Response(process.env.TEST_STATE);
    if (pathname.includes('/live/')) return new Response('{}', { status: 404 });
    throw new Error('READ ' + pathname);
  };
`)}`;

function row(app, extra = {}) {
  return {
    app,
    liveSha: LIVE,
    held: false,
    blockedByEnv: false,
    liveDiverged: false,
    inFlight: null,
    queued: null,
    lastOutcome: null,
    exhaustedSha: null,
    ...extra,
  };
}

function run(args, apps, input) {
  const dir = mkdtempSync(join(tmpdir(), 'main-follow-'));
  try {
    const output = join(dir, 'output');
    writeFileSync(output, '');
    const result = spawnSync(process.execPath, ['--import', network, ...args], {
      encoding: 'utf8',
      input,
      timeout: 20_000,
      env: {
        PATH: dir,
        TEST_STATE: JSON.stringify({
          meta: { stopped: false, lastEnqueuedSha: MAIN },
          hasDueWork: false,
          readyCount: 0,
          apps,
        }),
        ORIGIN: 'https://deploy.test',
        MODE: 'enabled',
        DEPLOY_COORDINATOR_ORIGIN: 'https://deploy.test',
        ACTIONS_ID_TOKEN_REQUEST_URL: 'https://oidc.test/token',
        ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'test',
        GITHUB_REPOSITORY: 'tutur3u/platform',
        GITHUB_REF: 'refs/heads/main',
        GITHUB_EVENT_NAME: 'schedule',
        GITHUB_SHA: MAIN,
        GITHUB_OUTPUT: output,
        MAIN_FOLLOW_DRIVER: 'enabled',
        MAIN_FOLLOW_RESOLVED: `roadmap:${BLOCKED}:failed:42`,
      },
    });
    return { ...result, output: readFileSync(output, 'utf8') };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('a blocked commit pauses its own app and names it, and the others go on', () => {
  const script = fileURLToPath(
    new URL('./main-follow-enqueue.mjs', import.meta.url)
  );
  for (const blocked of ENROLLED) {
    for (const held of blocked === 'roadmap' ? [false, true] : [false]) {
      const apps = ENROLLED.map((app) =>
        row(app, app === blocked ? { exhaustedSha: BLOCKED, held } : {})
      );
      const { stdout, stderr, output } = run([script], apps);
      assert.ok(
        stdout.includes(
          `${blocked} is paused. Reconcile exhausted publisher before release: ${blocked} ${BLOCKED}`
        ),
        stdout + stderr
      );
      const asked = [
        ...stdout.matchAll(/Coordinator unavailable for ([a-z-]+)/gu),
      ].map(([, app]) => app);
      assert.deepEqual(
        asked.sort(),
        ENROLLED.filter(
          (app) =>
            app !== blocked &&
            !Object.hasOwn(productionPublicationExemptions, app)
        ).sort()
      );
      assert.doesNotMatch(stdout + stderr, /WRITE|READ/u);
      assert.equal(output, '');
    }
  }
});

test('a blocked commit is always due, so the hourly run cannot end early', () => {
  const due = (extra) => {
    const apps = [row('teach', { liveSha: MAIN, ...extra })];
    const result = run(['--input-type=module', '-'], apps, probe);
    assert.equal(result.status, 0, result.stderr);
    return result.output;
  };
  assert.equal(due({}), 'due=false\n');
  assert.equal(due({ exhaustedSha: BLOCKED }), 'due=true\n');
});

test('the planning step passes its failure on to the run', () => {
  const job = workflow.slice(
    workflow.indexOf('  plan-and-enqueue:'),
    workflow.indexOf('  tag-and-dispatch:')
  );
  assert.match(job, /^ {8}run: node scripts\/ci\/main-follow-enqueue\.mjs$/mu);
  assert.doesNotMatch(workflow, /continue-on-error/u);
});
