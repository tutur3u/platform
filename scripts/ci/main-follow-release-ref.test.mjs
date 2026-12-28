// The hourly driver dispatches every app from its own release tag. Each app's
// publisher has its own release check, so a check that admits only main turns
// the driver's first tag for that app into a failed release. This runs every
// app the driver can enqueue through the check its workflow uses.
//
// These checks prove the tag's shape, app and commit. That the driver made the
// tag is proven by the deployment coordinator, which refuses a release tag
// without an active claim (apps/deploy-coordinator/src/release-tag-claim.test.ts).
import assert from 'node:assert/strict';
import test from 'node:test';
import { requireMainDispatchPin } from './independent-release-ci.mjs';
import {
  APP_WORKFLOWS,
  MAIN_FOLLOW_ADMITTED_APPS,
} from './main-follow-affected.mjs';
import { buildCatalogDispatch } from './main-follow-catalog.mjs';
import { admittedSource } from './satellite-workers-production.mjs';
import { tasksReleaseFence } from './tasks-release-fence.mjs';
import { assertWave1ReleaseRef } from './wave1-independent-publication.mjs';

const REPOSITORY = 'tutur3u/platform';
const SHA = 'a'.repeat(40);
const OTHER = 'b'.repeat(40);

// The checks shared by the serving, control and Mastermind publishers read the
// tag and main from GitHub: the tag names `tagged`, and main is at `main`.
const pin =
  ({ tagged = SHA, main = SHA, status = 'ahead' } = {}) =>
  (app, env) =>
    requireMainDispatchPin(
      env,
      SHA,
      ([, path]) => {
        if (path.includes('/git/ref/tags/'))
          return {
            ref: env.GITHUB_REF,
            object: { type: 'commit', sha: tagged },
          };
        if (path.endsWith('/git/ref/heads/main'))
          return {
            ref: 'refs/heads/main',
            object: { type: 'commit', sha: main },
          };
        return { status, behind_by: status === 'ahead' ? 0 : 1 };
      },
      { expectedScope: app, head: SHA }
    );

const CHECKS = {
  'serving-workers-production.yaml': pin(),
  'mastermind-cloudflare.yaml': pin(),
  'coordination-cloudflare.yaml': pin(),
  'cron-control-cloudflare.yaml': pin(),
  'devbox-control-cloudflare.yaml': pin(),
  'satellite-workers-production.yaml': (app, env) =>
    admittedSource({
      ...env,
      APP: app,
      INDEPENDENT_RELEASE: 'true',
      SOURCE_SHA: SHA,
    }),
  'wave1-native-production.yaml': (app, env) =>
    assertWave1ReleaseRef(
      {
        ...env,
        APP: app,
        WAVE1_INDEPENDENT_RELEASE: 'true',
        WAVE1_REQUESTED_SHA: SHA,
        DEPLOY_COORDINATOR_MODE: 'enforce',
      },
      SHA
    ),
  'tasks-cloudflare.yaml': (app, env) =>
    tasksReleaseFence(
      {
        ...env,
        TASKS_INDEPENDENT_RELEASE: 'true',
        GITHUB_ACTIONS: 'true',
        TASKS_PUBLICATION_ENVIRONMENT: 'tasks-production',
        TASKS_REQUESTED_SHA: SHA,
        DEPLOY_COORDINATOR_MODE: 'enforce',
        DC_PROJECT: 'tasks',
        DC_ENVIRONMENT: 'production',
      },
      SHA
    ),
};

function dispatchEnv(app, ref) {
  return {
    GITHUB_REPOSITORY: REPOSITORY,
    GITHUB_EVENT_NAME: 'workflow_dispatch',
    GITHUB_SHA: SHA,
    GITHUB_REF: ref,
    GITHUB_WORKFLOW_REF: `${REPOSITORY}/.github/workflows/${APP_WORKFLOWS[app]}@${ref}`,
  };
}

function driverTag(app) {
  const dispatch = buildCatalogDispatch({
    app,
    sha: SHA,
    dispatchId: `${app}:${SHA}:1:${'c'.repeat(12)}`,
    observedCurrentSha: null,
    stopRevision: 0,
  });
  assert.equal(dispatch.workflow, APP_WORKFLOWS[app]);
  return dispatch.tag;
}

test('the driver list is not empty and every workflow in it has a check here', () => {
  assert.ok(MAIN_FOLLOW_ADMITTED_APPS.length > 0);
  for (const app of MAIN_FOLLOW_ADMITTED_APPS)
    assert.equal(typeof CHECKS[APP_WORKFLOWS[app]], 'function', app);
});

for (const app of MAIN_FOLLOW_ADMITTED_APPS) {
  test(`${app} accepts the driver's own tag and main, and no other ref`, () => {
    const check = CHECKS[APP_WORKFLOWS[app]];
    const accepts = (ref) =>
      assert.doesNotThrow(() => check(app, dispatchEnv(app, ref)), ref);
    accepts('refs/heads/main');
    accepts(driverTag(app));
    const other = app === 'chat' ? 'cms' : 'chat';
    for (const ref of [
      `refs/tags/release/${other}/${SHA.slice(0, 12)}`,
      `refs/tags/release/${app}/${OTHER.slice(0, 12)}`,
      `refs/tags/release/${app}/${SHA}`,
      `refs/tags/${app}/${SHA.slice(0, 12)}`,
      `refs/heads/release/${app}/${SHA.slice(0, 12)}`,
      'refs/heads/feature',
      'refs/heads/production',
    ])
      assert.throws(() => check(app, dispatchEnv(app, ref)), undefined, ref);
  });
}

test('a tag that names another commit, or one that is not on main, is refused', () => {
  const env = dispatchEnv('calendar', driverTag('calendar'));
  assert.throws(
    () => pin({ tagged: OTHER })('calendar', env),
    /Release tag commit differs from source/
  );
  assert.throws(
    () => pin({ main: OTHER, status: 'diverged' })('calendar', env),
    /not reachable from refs\/heads\/main/
  );
});
