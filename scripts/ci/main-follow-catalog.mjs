// Main-pinned dispatch catalog and strict allowlist validator for Job 2
// (release-tagger). Uses Node.js built-ins only.
// Held apps (`web`, `deploy-coordinator`) are intentionally excluded.
// Agreed S2 CAS contract: once publishers declare optional input
// `observed_current_sha` (default ''), buildCatalogDispatch passes
// `observedCurrentSha ?? ''` so <app>:production grants enforce atomic CAS.
import assert from 'node:assert/strict';

export const S2_OBSERVED_CURRENT_SHA_INPUT = 'observed_current_sha';

const APP_PATTERN = /^[a-z0-9][a-z0-9-]{0,63}$/u;
const SHA = /^[0-9a-f]{40}$/u;
const DISPATCH_ID_PATTERN =
  /^[a-z0-9-]+:[0-9a-f]{40}:[1-9]\d{0,3}:[a-f0-9]{12}$/u;
const RELEASE_TAG_PATTERN =
  /^refs\/tags\/release\/([a-z0-9][a-z0-9-]{0,63})\/([a-f0-9]{12})$/u;

const servingEntry = (app) => ({
  workflow: 'serving-workers-production.yaml',
  inputs: (sha) => ({
    release: true,
    source_sha: sha,
    app,
    rehearse: false,
    supersede: '',
  }),
});

const wave1Entry = (app) => ({
  workflow: 'wave1-native-production.yaml',
  inputs: (sha) => ({ release: true, source_sha: sha, app }),
});

const satelliteEntry = (app) => ({
  workflow: 'satellite-workers-production.yaml',
  inputs: (sha) => ({ release: true, source_sha: sha, app }),
});

const controlEntry = (app) => ({
  workflow: `${app}-cloudflare.yaml`,
  inputs: (sha) => ({ release: true, source_sha: sha }),
});

export const CATALOG_BY_APP = Object.freeze({
  roadmap: servingEntry('roadmap'),
  admin: servingEntry('admin'),
  contacts: servingEntry('contacts'),
  track: servingEntry('track'),
  learn: servingEntry('learn'),
  teach: servingEntry('teach'),
  nova: servingEntry('nova'),
  tools: servingEntry('tools'),
  lms: servingEntry('lms'),
  ai: servingEntry('ai'),
  git: servingEntry('git'),
  wiki: servingEntry('wiki'),
  apps: wave1Entry('apps'),
  calendar: wave1Entry('calendar'),
  mail: wave1Entry('mail'),
  finance: wave1Entry('finance'),
  drive: wave1Entry('drive'),
  tasks: {
    workflow: 'tasks-cloudflare.yaml',
    inputs: (sha) => ({ release: true, source_sha: sha }),
  },
  chat: satelliteEntry('chat'),
  cms: satelliteEntry('cms'),
  'docs-app': satelliteEntry('docs-app'),
  external: satelliteEntry('external'),
  forms: satelliteEntry('forms'),
  inventory: satelliteEntry('inventory'),
  marketing: satelliteEntry('marketing'),
  pay: satelliteEntry('pay'),
  rewise: satelliteEntry('rewise'),
  sheets: satelliteEntry('sheets'),
  shortener: satelliteEntry('shortener'),
  slides: satelliteEntry('slides'),
  storefront: satelliteEntry('storefront'),
  workspace: satelliteEntry('workspace'),
  mastermind: {
    workflow: 'mastermind-cloudflare.yaml',
    inputs: (sha) => ({ release: true, source_sha: sha }),
  },
  coordination: controlEntry('coordination'),
  'cron-control': controlEntry('cron-control'),
  'devbox-control': controlEntry('devbox-control'),
});

/**
 * Condition (4) + M9.4: Strict allowlist requiring catalog workflow AND exact
 * same-app `refs/tags/release/<app>/<sha12>`.
 */
export function assertAllowedDispatchTarget({ app, workflow, ref, sha }) {
  assert.ok(
    Object.hasOwn(CATALOG_BY_APP, app),
    `Unknown or non-auto-dispatch app: ${app}`
  );
  assert.equal(
    CATALOG_BY_APP[app].workflow,
    workflow,
    `Workflow ${workflow} does not match catalog for ${app}`
  );
  assert.match(sha ?? '', SHA, 'Invalid 40-hex SHA');
  const match = RELEASE_TAG_PATTERN.exec(ref ?? '');
  assert.ok(match, `Disallowed dispatch ref: ${ref}`);
  assert.equal(
    match[1],
    app,
    `Dispatch tag scope ${match[1]} does not match app ${app}`
  );
  assert.equal(
    match[2],
    sha.slice(0, 12),
    'Dispatch tag sha12 does not match SHA'
  );
}

/**
 * N5: Consumes ONLY regex-validated (app, sha, dispatchId, observedCurrentSha,
 * stopRevision) from a claim item and builds {workflow, tag, inputs} solely
 * from this main-pinned catalog (ignoring any server-supplied values).
 */
export function buildCatalogDispatch(rawClaim) {
  assert.ok(
    rawClaim && typeof rawClaim === 'object',
    'Claim item must be an object'
  );
  const app = String(rawClaim.app ?? '');
  assert.match(app, APP_PATTERN, `Invalid app name: ${app}`);
  assert.ok(
    Object.hasOwn(CATALOG_BY_APP, app),
    `App is not admitted in main-pinned catalog: ${app}`
  );
  const sha = String(rawClaim.sha ?? '');
  assert.match(sha, SHA, 'Invalid 40-hex SHA in claim');
  const dispatchId = String(rawClaim.dispatchId ?? '');
  assert.match(dispatchId, DISPATCH_ID_PATTERN, 'Invalid dispatchId in claim');
  assert.ok(
    dispatchId.startsWith(`${app}:${sha}:`),
    'dispatchId does not bind to app and sha'
  );
  const observedCurrentSha =
    rawClaim.observedCurrentSha === null ||
    rawClaim.observedCurrentSha === undefined
      ? null
      : String(rawClaim.observedCurrentSha);
  if (observedCurrentSha !== null) {
    assert.match(observedCurrentSha, SHA, 'Invalid observedCurrentSha');
  }
  const stopRevision = rawClaim.stopRevision;
  assert.ok(
    typeof stopRevision === 'number' &&
      Number.isInteger(stopRevision) &&
      stopRevision >= 0,
    'Invalid stopRevision in claim'
  );

  const entry = CATALOG_BY_APP[app];
  const tag = `refs/tags/release/${app}/${sha.slice(0, 12)}`;
  const built = {
    app,
    sha,
    dispatchId,
    observedCurrentSha,
    stopRevision,
    workflow: entry.workflow,
    tag,
    inputs: {
      ...entry.inputs(sha),
      ...(observedCurrentSha &&
      !['coordination', 'cron-control', 'devbox-control'].includes(app)
        ? { [S2_OBSERVED_CURRENT_SHA_INPUT]: observedCurrentSha }
        : {}),
    },
  };
  assertAllowedDispatchTarget({
    app: built.app,
    workflow: built.workflow,
    ref: built.tag,
    sha: built.sha,
  });
  return built;
}
