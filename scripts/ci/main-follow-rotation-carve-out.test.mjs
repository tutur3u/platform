import assert from 'node:assert/strict';
import test from 'node:test';
import {
  COORDINATION_SATELLITES,
  COORDINATION_WEB_DELEGATED,
  switchDeferredWorkers,
} from './app-coordination-inventory.mjs';
import { CATALOG_BY_APP } from './main-follow-catalog.mjs';
import {
  checkAutomaticPublicationHold,
  ROTATION_CARVE_OUT_ACTIVE,
  ROTATION_CARVE_OUT_OUTSIDE,
  rotationCarveOutApps,
} from './main-follow-policy-hold.mjs';
import { executePlannedItems } from './main-follow-tagger.mjs';

// The switch's target list (41 signer/secret holders, Infrastructure and
// Meet among them) plus the web-delegated Shortener. Pinned here, so a change
// to the inventory or the carve-out has to change this list in review.
const PINNED_SATELLITE_WORKERS = [
  'tuturuuu-infrastructure',
  'tuturuuu-ai',
  'tuturuuu-apps',
  'tuturuuu-calendar',
  'tuturuuu-chat',
  'tuturuuu-cms',
  'tuturuuu-contacts',
  'tuturuuu-docs-app',
  'tuturuuu-drive',
  'tuturuuu-external',
  'tuturuuu-finance',
  'tuturuuu-forms',
  'tuturuuu-git',
  'tuturuuu-inventory',
  'tuturuuu-learn',
  'tuturuuu-lettin',
  'tuturuuu-mail',
  'tuturuuu-mastermind',
  'tuturuuu-meet',
  'tuturuuu-nova',
  'tuturuuu-parley',
  'tuturuuu-pay',
  'tuturuuu-playground',
  'tuturuuu-rewise',
  'tuturuuu-sheets',
  'tuturuuu-slides',
  'tuturuuu-storefront',
  'tuturuuu-tasks',
  'tuturuuu-teach',
  'tuturuuu-tools',
  'tuturuuu-track',
  'tuturuuu-whiteboards',
  'tuturuuu-wiki',
  'tuturuuu-workspace',
  'tuturuuu-worlds',
];

// Catalog apps outside the step-4 target set and its freeze. Other holds may
// still apply.
const NOT_CARVED_OUT_CATALOG_APPS = [
  'roadmap',
  'lms',
  'marketing',
  'coordination',
];

const admit = () => undefined;

const SHA = 'a'.repeat(40);

test('the carve-out is active until its own reviewed lift', () => {
  assert.equal(ROTATION_CARVE_OUT_ACTIVE, true);
});

test('the carve-out covers exactly the step-4 target Workers', () => {
  const satelliteWorkers = Object.values(COORDINATION_SATELLITES).map(
    ({ worker }) => worker
  );
  assert.deepEqual(
    [...satelliteWorkers].sort(),
    [...PINNED_SATELLITE_WORKERS].sort()
  );
  assert.deepEqual(
    Object.values(COORDINATION_WEB_DELEGATED).map(({ worker }) => worker),
    ['tuturuuu-shortener']
  );
  const apps = rotationCarveOutApps();
  for (const app of Object.keys(COORDINATION_SATELLITES)) {
    assert.ok(apps.has(app), `${app} must be carved out`);
  }
  for (const { app } of switchDeferredWorkers()) {
    assert.ok(apps.has(app), `deferred ${app} must be carved out`);
  }
  for (const app of [
    'admin',
    'meet',
    'shortener',
    'lettin',
    'parley',
    'web',
    'cron-control',
    'devbox-control',
  ]) {
    assert.ok(apps.has(app), `${app} must be carved out`);
  }
  for (const app of NOT_CARVED_OUT_CATALOG_APPS) {
    assert.equal(apps.has(app), false, `${app} is not a step-4 target`);
  }
  assert.deepEqual(
    [...ROTATION_CARVE_OUT_OUTSIDE],
    NOT_CARVED_OUT_CATALOG_APPS
  );
});

test('every catalog app is either carved out or listed outside the target set', () => {
  const apps = rotationCarveOutApps();
  for (const app of Object.keys(CATALOG_BY_APP)) {
    assert.ok(
      apps.has(app) !== NOT_CARVED_OUT_CATALOG_APPS.includes(app),
      `${app} must be in exactly one of the carve-out or the outside list`
    );
  }
});

test('only deferred signers, web and database key holders remain frozen', () => {
  const held = [];
  for (const app of rotationCarveOutApps()) {
    const options = {
      sharedWorkflow: CATALOG_BY_APP[app]?.workflow,
      holdFn: admit,
    };
    if (checkAutomaticPublicationHold(app, options).held) held.push(app);
    assert.equal(
      checkAutomaticPublicationHold(app, { ...options, fullFreeze: true }).held,
      true,
      app
    );
  }
  assert.deepEqual(held.sort(), [
    'cron-control',
    'devbox-control',
    'lettin',
    'parley',
    'web',
  ]);
});

test('an app the carve-out has not classified is held', () => {
  // An app dropped from the inventory is neither a target nor listed outside.
  const withoutLearn = () => {
    const apps = rotationCarveOutApps();
    apps.delete('learn');
    return apps;
  };
  const dropped = checkAutomaticPublicationHold('learn', {
    sharedWorkflow: CATALOG_BY_APP.learn.workflow,
    holdFn: admit,
    carveOutApps: withoutLearn,
  });
  assert.equal(dropped.held, true);
  assert.match(dropped.reason, /has not classified learn/u);
  const unknown = checkAutomaticPublicationHold('brand-new-app', {
    holdFn: admit,
  });
  assert.equal(unknown.held, true);
  assert.match(unknown.reason, /has not classified brand-new-app/u);
  // undefined takes the default list, so it is not an unreadable case here.
  for (const outsideApps of [[], null, 'roadmap', { roadmap: true }]) {
    const res = checkAutomaticPublicationHold('roadmap', {
      sharedWorkflow: CATALOG_BY_APP.roadmap.workflow,
      holdFn: admit,
      outsideApps,
    });
    assert.equal(res.held, true, `outsideApps=${JSON.stringify(outsideApps)}`);
  }
});

test('an unreadable inventory holds every app', () => {
  for (const carveOutApps of [
    () => new Set(),
    () => undefined,
    () => ['learn'],
    () => {
      throw new Error('inventory import failed');
    },
  ]) {
    const res = checkAutomaticPublicationHold('roadmap', {
      sharedWorkflow: CATALOG_BY_APP.roadmap.workflow,
      holdFn: admit,
      carveOutApps,
    });
    assert.equal(res.held, true);
    assert.match(res.reason, /unreadable|POLICY_UNREADABLE/u);
  }
});

test('the carve-out turns off only on an explicit false', () => {
  for (const carveOutActive of [true, undefined, null, 0, '', 'false']) {
    const res = checkAutomaticPublicationHold('cron-control', {
      sharedWorkflow: CATALOG_BY_APP['cron-control'].workflow,
      holdFn: admit,
      carveOutActive,
    });
    assert.equal(res.held, true, `carveOutActive=${String(carveOutActive)}`);
  }
  const lifted = checkAutomaticPublicationHold('cron-control', {
    sharedWorkflow: CATALOG_BY_APP['cron-control'].workflow,
    holdFn: admit,
    carveOutActive: false,
  });
  assert.equal(lifted.held, false);
});

test('apps outside the target set keep the ordinary policy path', () => {
  const live = checkAutomaticPublicationHold('roadmap', {
    sharedWorkflow: CATALOG_BY_APP.roadmap.workflow,
  });
  assert.equal(live.held, false);
  const policyHeld = checkAutomaticPublicationHold('lms', {
    sharedWorkflow: CATALOG_BY_APP.lms.workflow,
    holdFn: () => 'held: operator stop',
  });
  assert.deepEqual(
    { held: policyHeld.held, reason: policyHeld.reason },
    { held: true, reason: 'held: operator stop' }
  );
});

test('dispatch-time re-read skips a carved-out app before any tag or dispatch', async () => {
  const dispatched = [];
  const coordinator = {
    verifyStop: async () => ({ ok: true, value: { allowed: true } }),
  };
  const tagged = [];
  const tagger = {
    verifyLiveNotAdvanced: async () => ({ ok: true }),
    verifyGreenSha: async () => ({ ok: true }),
    createReleaseTag: async ({ app }) => {
      tagged.push(app);
      return { ok: true };
    },
    dispatchWorkflow: async ({ app }) => {
      dispatched.push(app);
      return { ok: true, runId: 900 };
    },
  };
  // roadmap, outside the target set, shows the stubs do reach dispatch.
  const planned = ['cron-control', 'roadmap'].map((app) => ({
    app,
    sha: SHA,
    dispatchId: `${app}:${SHA}:1:${'b'.repeat(12)}`,
    observedCurrentSha: null,
    stopRevision: 0,
  }));
  const logs = [];
  const res = await executePlannedItems({
    planned,
    checkPublicationHold: (app, options) =>
      checkAutomaticPublicationHold(app, { ...options, holdFn: admit }),
    newestGreenSha: SHA,
    coordinator,
    tagger,
    log: (line) => logs.push(line),
  });
  assert.deepEqual(tagged, ['roadmap']);
  assert.deepEqual(dispatched, ['roadmap']);
  const { outcomes } = res;
  assert.ok(
    outcomes.some(
      (o) =>
        o.kind === 'fail' &&
        o.payload.app === 'cron-control' &&
        o.payload.reason === 'PRODUCTION_PUBLICATION_HELD'
    ),
    JSON.stringify(outcomes)
  );
  assert.ok(
    logs.some((line) => /GH-446 cron-control database key holder/u.test(line))
  );
});
