// Runs the real workflow step against throwaway repositories: a pull request is
// a merge commit on top of its base, a push is a plain commit.
const assert = require('node:assert/strict');
const { execFileSync, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { selectFindings } = require('./security-route-changes');
const { digest } = require('./security-route-reviewed-signed-in');
const { readWorkflow } = require('./workflow-yaml-test-helper');

const step = readWorkflow('route-permissions.yaml').jobs.changes.steps.find(
  ({ run }) => run
);
const api = 'apps/web/src/app/api';
const first = `${api}/first/route.ts`;
const second = `${api}/second/route.ts`;
const open = `${api}/open/route.ts`;
const delegated = `${api}/delegated/route.ts`;
const handler = 'packages/meet-core/src/routes/delegated/route.ts';
const guard = 'packages/auth/src/session.ts';
const registry = 'scripts/ci/security-route-reviewed-signed-in.js';
const sharedList = 'scripts/ci/security-route-shared-reviews.json';
const baseline = 'scripts/ci/security-route-baseline.json';
const checkFile = 'scripts/ci/security-route-changes.js';
const scanner = 'scripts/ci/security-route-permissions.js';
const reviewed = 'export const GET = wrapped();\n';
const unguarded = 'export async function GET() { return Response.json({}); }\n';
const guardSource = 'export const wrapped = () => checkSession(handler);\n';
const reviewBy = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);

const sharedReviews = (contents) =>
  JSON.stringify([
    {
      reviewer: 'reviewer',
      review_by: reviewBy,
      files: [`${digest(contents)}  ${guard}`],
    },
  ]);

function registryWith(routes) {
  const review = {
    digest: digest(reviewed),
    imports: [guard],
    scope: 'GET requires a session',
    reviewer: 'reviewer',
    review_by: reviewBy,
  };
  const entries = Object.fromEntries(routes.map((route) => [route, review]));
  const source = fs.readFileSync(
    path.join(__dirname, path.basename(registry)),
    'utf8'
  );
  return `${source}\nmodule.exports.REVIEWED_SIGNED_IN_ROUTES = ${JSON.stringify(entries)};\n`;
}

function checkFiles() {
  return Object.fromEntries(
    fs
      .readdirSync(__dirname)
      .filter((name) => /^security-route-.*(?<!\.test)\.js$/.test(name))
      .map((name) => [
        `scripts/ci/${name}`,
        fs.readFileSync(path.join(__dirname, name), 'utf8'),
      ])
  );
}

function repository(t, overrides = {}) {
  const box = fs.mkdtempSync(path.join(os.tmpdir(), 'route-changes-'));
  t.after(() => fs.rmSync(box, { recursive: true, force: true }));
  const root = path.join(box, 'repo');
  const temp = path.join(box, 'runner-temp');
  fs.mkdirSync(root);
  fs.mkdirSync(temp);
  const git = (...args) =>
    execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
  const commit = (files) => {
    for (const [file, contents] of Object.entries(files)) {
      const absolute = path.join(root, file);
      if (contents === null) {
        fs.rmSync(absolute, { force: true });
        continue;
      }
      fs.mkdirSync(path.dirname(absolute), { recursive: true });
      fs.writeFileSync(absolute, contents);
    }
    git('add', '-A');
    git('commit', '--quiet', '--no-verify', '-m', 'change');
    return git('rev-parse', 'HEAD');
  };
  git('init', '--quiet', '--initial-branch=main');
  git('config', 'user.email', 'test@example.invalid');
  git('config', 'user.name', 'Route Changes Test');
  git('config', 'commit.gpgsign', 'false');
  const base = commit({
    ...checkFiles(),
    [registry]: registryWith([first, second]),
    [sharedList]: sharedReviews(guardSource),
    [baseline]: '[]',
    [guard]: guardSource,
    [first]: reviewed,
    [second]: reviewed,
    // Already a finding, so changes elsewhere must not answer for it.
    [open]: unguarded,
    [delegated]:
      "export { GET } from '@tuturuuu/meet-core/routes/delegated/route.ts';\n",
    'packages/meet-core/package.json': '{}',
    [handler]: 'export const GET = withSessionAuth(async () => read());\n',
    'README.md': 'base\n',
    ...overrides,
  });
  const run = (event, pushBase = '', env = {}) => {
    const result = spawnSync('bash', ['-c', step.run], {
      cwd: root,
      encoding: 'utf8',
      env: {
        HOME: box,
        PATH: process.env.PATH,
        RUNNER_TEMP: temp,
        EVENT_NAME: event,
        PUSH_BASE: pushBase,
        ...env,
      },
    });
    const report = path.join(temp, 'route-changes.json');
    return {
      ...result,
      files: fs.existsSync(report)
        ? JSON.parse(fs.readFileSync(report, 'utf8')).findings.map(
            ({ file }) => file
          )
        : null,
    };
  };
  return {
    base,
    commit,
    run,
    pullRequest(files) {
      git('checkout', '--quiet', '-b', 'topic');
      commit(files);
      git('checkout', '--quiet', '--detach', base);
      git('merge', '--quiet', '--no-ff', '--no-verify', '-m', 'merge', 'topic');
      return run('pull_request');
    },
  };
}

function assertFindings(result, files) {
  assert.deepEqual(result.files, files, result.stderr);
  assert.equal(result.status, files.length ? 1 : 0, result.stderr);
}

test('a change that touches no route does not answer for earlier findings', (t) => {
  const repo = repository(t);
  assertFindings(repo.pullRequest({ 'README.md': 'edited\n' }), []);
});

test('a new open route and an edit to a known one are findings', (t) => {
  const added = `${api}/added/route.ts`;
  assertFindings(repository(t).pullRequest({ [added]: unguarded }), [added]);
  assertFindings(
    repository(t).pullRequest({ [open]: `${unguarded}// edited\n` }),
    [open]
  );
});

test('a route in a directory with an unusual name is not skipped', (t) => {
  const added = `${api}/caf\u00e9/route.ts`;
  assertFindings(repository(t).pullRequest({ [added]: unguarded }), [added]);
});

test('an edited shared file loses its review once, for every route', (t) => {
  const result = repository(t).pullRequest({ [guard]: `${guardSource}//\n` });
  assertFindings(result, [guard]);
  assert.match(result.stderr, /2 reviewed route\(s\) rely on it/);
});

test('an edited reviewed route loses its own review', (t) => {
  assertFindings(repository(t).pullRequest({ [first]: `${reviewed}//\n` }), [
    first,
  ]);
});

test('a guard removed outside the route file is still a finding', (t) => {
  assertFindings(repository(t).pullRequest({ [handler]: unguarded }), [
    delegated,
  ]);
});

test('pushes are compared with the commit before the push', (t) => {
  const repo = repository(t);
  repo.commit({ [guard]: `${guardSource}//\n` });
  repo.commit({ 'README.md': 'later commit in the same push\n' });
  assertFindings(repo.run('push', repo.base), [guard]);
});

test('git path settings do not hide an edit to the route check', (t) => {
  for (const env of [
    {},
    { GIT_LITERAL_PATHSPECS: '1' },
    { GIT_GLOB_PATHSPECS: '1' },
    { GIT_NOGLOB_PATHSPECS: '1' },
    { GIT_ICASE_PATHSPECS: '1' },
  ]) {
    const repo = repository(t);
    repo.commit({ [checkFile]: `${checkFiles()[checkFile]}// edited\n` });
    const result = repo.run('push', repo.base, env);
    assertFindings(result, []);
    assert.match(result.stdout, /This change edits the route check/);
  }
});

test('a checkout without the route check files fails', (t) => {
  const repo = repository(t);
  repo.commit(
    Object.fromEntries(
      [...Object.keys(checkFiles()), sharedList, baseline].map((file) => [
        file,
        null,
      ])
    )
  );
  const result = repo.run('push', repo.base);
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stdout, /lists no route check files/);
  assert.equal(result.files, null);
});

test('a missing base or a checkout that is not a merge fails the check', (t) => {
  for (const [event, base] of [
    ['push', '0'.repeat(40)],
    ['push', ''],
    ['push', '--output=x'],
    ['pull_request', ''],
  ]) {
    const result = repository(t).run(event, base);
    assert.notEqual(result.status, 0, `${event} ${base}`);
    assert.equal(result.files, null);
  }
});

test('a renewed review passes and names every file it clears', (t) => {
  const edited = `${guardSource}// reviewed\n`;
  const result = repository(t).pullRequest({
    [guard]: edited,
    [sharedList]: sharedReviews(edited),
  });
  assertFindings(result, []);
  assert.match(result.stdout, /::warning::This change edits the route check/);
  for (const file of [guard, first, second])
    assert.ok(
      result.stdout.includes(
        `Reported only by the base version of this check: ${file}`
      ),
      file
    );
});

test('removing a review entry from the check is a finding', (t) => {
  assertFindings(
    repository(t).pullRequest({ [registry]: registryWith([first]) }),
    [second]
  );
});

test('a change that disables the check cannot hide what the base version finds', (t) => {
  const added = `${api}/added/route.ts`;
  const result = repository(t).pullRequest({
    [added]: unguarded,
    [checkFile]: "console.log('disabled');\n",
  });
  // The base version reports first, before any code of the change runs.
  const [before, after] = result.stdout.split(
    'Result of the version in this change:'
  );
  assert.match(before, /::warning::This change edits the route check/);
  assert.match(before, /Route permission check: 1 finding\(s\)/);
  assert.match(after, /disabled/);
  assert.ok(result.stderr.includes(added));
});

test('a check that cannot run fails the step', (t) => {
  for (const files of [
    { [sharedList]: '[{ "files": ["broken"] }]' },
    { [scanner]: 'throw new Error("broken");\n' },
    { [checkFile]: null },
  ]) {
    const result = repository(t).pullRequest(files);
    assert.notEqual(result.status, 0);
    assert.equal(result.files, null);
  }
});

test('a base from before this check uses the version in the change', (t) => {
  const repo = repository(t, { [checkFile]: null });
  const result = repo.pullRequest({
    [checkFile]: checkFiles()[checkFile],
    [open]: `${unguarded}// edited\n`,
  });
  assertFindings(result, [open]);
  assert.match(result.stdout, /::warning::The base has no route check/);
});

test('a route that starts to rely on an unreviewed shared file is a finding', () => {
  const stale = (routes) => ({ kind: 'shared-file', file: guard, routes });
  const known = [stale([first])];
  const none = new Set();
  assert.deepEqual(selectFindings([stale([first])], known, none), []);
  assert.equal(selectFindings([stale([first, second])], known, none).length, 1);
  assert.equal(
    selectFindings([stale([first])], known, new Set([first])).length,
    1
  );
  assert.equal(
    selectFindings([stale([first])], known, new Set([guard])).length,
    1
  );
});
