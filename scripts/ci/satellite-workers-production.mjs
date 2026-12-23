import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { appendFileSync, createReadStream, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  committedMountBases,
  readCommittedConfig,
} from '../active-app-mounts.mjs';
import {
  assertGitHubCompareAncestor,
  parseReleaseTagRef,
  readObservedMainHeads,
  writeMainHeadOutput,
  requireAppReleaseCi,
  writeObservedMainHead,
} from './independent-release-ci.mjs';
import { prepareUpload } from './marketing-previous-assets.mjs';
import { PINNED_LINEAGES } from './pinned-secret-lineage.mjs';
import { githubDeadline, githubRead } from './satellite-github-read.mjs';
import { executeGatedPublisher } from './satellite-upload-gate.mjs';
import { proveUploadNotServing } from './satellite-worker-writes.mjs';
import { publicationRun } from './serving-workers-identity.mjs';
import { publish, restore } from './serving-workers.mjs';

const SHA = /^[0-9a-f]{40}$/u;
const PREVIEW_HEX_PREFIX = /^[0-9a-f]{8}$/u;
const WORKERS_DEV_SUBDOMAIN = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/u;

// [artifactPrefix, archive, profile, options?]
const apps = {
  chat: ['chat-cutover', 'chat-cutover.tar.gz', false],
  cms: ['cms-cutover-production', 'cms-native.tar.gz', false],
  // The tenant renderer stays off tuturuuu.com: its first-party host answers
  // only /api/build-info and every other path is 404 (apps/cms-renderer).
  'cms-renderer': [
    'cms-renderer-native',
    'cms-renderer-native-artifact.tar.gz',
    false,
    {
      artifactSuffix: '-production',
      origins: ['https://cms-renderer.tuturuuu.com'],
      probes: [''],
      expectedProbes: { '': { status: 404 } },
    },
  ],
  'docs-app': [
    'docs-app-native',
    'native.tar.gz',
    false,
    { artifactSuffix: '-production', apexBase: '/docs' },
  ],
  external: [
    'external-native',
    'native.tar.gz',
    false,
    {
      artifactSuffix: '-production',
      apexBase: '/external',
      handUploadedBaseline: {
        commit: 'a5d68f0eb60c5b0a068bd0e6aeb3fee58ac37e3c',
        versionId: 'cf550fbc-addf-4e6a-b90d-b848a4c9dac2',
        reason:
          'First satellite-workers-production publish replacing the hand-uploaded External Worker build, whose serving version cf550fbc is a secret-only write with no build identity in its message',
      },
    },
  ],
  forms: ['forms-cutover', 'forms-native-production.tar.gz', false],
  pay: [
    'pay-cutover-production',
    'pay-production-artifact.tar.gz',
    true,
    {
      // Pinned by the live build-info commit and the serving version id, so
      // it admits one replacement: the 100% version a3901c29 (a secret-only
      // write, empty message) whose build-info reports a commit on main.
      handUploadedBaseline: {
        commit: '569404c1b04de10e4d182dd082a8a3525c5b221a',
        versionId: 'a3901c29-78d7-40d7-be80-3bb62c02784a',
        reason:
          'First satellite-workers-production publish replacing the Pay Worker build 569404c1b0 (2026-11-14), whose serving version a3901c29 is a 2026-11-22 secret-only write with no build identity in its message',
      },
    },
  ],
  inventory: [
    'inventory-cutover',
    'inventory-native-production.tar.gz',
    false,
    {
      handUploadedBaseline: {
        commit: 'a31e86cbc06e1cc886dd95ca0cc81d7de8e00231',
        versionId: '0a2ed5a4-ec2e-4fc1-8562-db8361ff07d0',
        offBranch: true,
        reason:
          'First satellite-workers-production publish replacing the hand-uploaded Inventory Worker build, whose serving version 0a2ed5a4 has no build identity in its message; its build-info commit a31e86cbc06e is not on main',
      },
    },
  ],
  marketing: [
    'marketing-native',
    'native.tar.gz',
    false,
    {
      artifactSuffix: '-production',
      origins: ['https://marketing.tuturuuu.com'],
      keepsPreviousAssets: true,
      probes: [''],
      handUploadedBaseline: {
        // Pinned by version only: build-info answers from web and reports
        // web's commit, so the deployment readback identifies the build.
        versionId: '1614f72a-e564-420e-9f0a-c879747abea2',
        reason:
          'First satellite-workers-production publish replacing the hand-uploaded Marketing Worker build (deployment 675c8e64-4bc3-48bb-8d43-04ff7c1a4383) whose /api/build-info proxied to web',
      },
    },
  ],
  playground: [
    'playground-native',
    'native.tar.gz',
    false,
    {
      artifactSuffix: '-production',
      apexBase: '/playground',
      expectedProbes: { '': { status: 401 } },
    },
  ],
  rewise: [
    'rewise-cutover-production',
    'rewise-cutover.tar.gz',
    false,
    {
      origins: ['https://rewise.tuturuuu.com'],
      probes: [''],
      expectedProbes: {
        '': { status: 308, location: 'https://tuturuuu.com/mira' },
      },
      handUploadedBaseline: {
        commit: '51c4a2f2b91a9a2389edd598de16ec52c8f1d210',
        versionId: 'cad3a5f0-6c14-4712-8cb5-42599b1cb5b3',
        reason:
          'First satellite-workers-production publish replacing the 2026-11-21 hand-uploaded Rewise Worker build (deployment e8638f01-ca63-4de5-8fe7-8955616dc762)',
      },
    },
  ],
  sheets: [
    'sheets-native',
    'native.tar.gz',
    false,
    { artifactSuffix: '-production', apexBase: '/sheets' },
  ],
  shortener: [
    'shortener-native',
    'native.tar.gz',
    false,
    {
      artifactSuffix: '-production',
      origins: ['https://ttr.gg'],
      probes: [''],
      handUploadedBaseline: {
        commit: '1b27b8bbcec2ea6a1953a8e3281a738161449967',
        versionId: '047357b5-c679-465e-92bc-acd719d3ccc6',
        reason:
          'First satellite-workers-production publish replacing the 2026-11-21 local hand-uploaded Shortener Worker build (deployment 8890be83-c04a-4f9b-afda-82b337cafb5c)',
      },
    },
  ],
  slides: [
    'slides-native',
    'native.tar.gz',
    false,
    { artifactSuffix: '-production', apexBase: '/slides' },
  ],
  storefront: [
    'storefront-cutover-production',
    'storefront-production-artifact.tar.gz',
    false,
    {
      origins: ['https://store.tuturuuu.com'],
      probes: ['', '/demo'],
      handUploadedBaseline: {
        commit: '95fad90e527fe3a2a24b3e0df12e3445901a7cbe',
        versionId: 'b79242bf-838f-40b6-ae41-437116b69d64',
        reason:
          'First satellite-workers-production publish replacing the 2026-11-12 hand-uploaded Storefront Worker build (deployment 64bc0c88-93ed-40f2-9e1e-ab436a298eca)',
      },
    },
  ],
  workspace: [
    'workspace-native',
    'native.tar.gz',
    false,
    {
      artifactSuffix: '-production',
      origins: ['https://workspace.tuturuuu.com'],
      probes: ['', '/login'],
      handUploadedBaseline: {
        // Pinned by version only: build-info here reports web's commit.
        versionId: '2f109303-6d07-4e90-b26f-52e1b62523bd',
        lineage: PINNED_LINEAGES['tuturuuu-workspace'],
        reason:
          'First satellite-workers-production publish replacing the hand-uploaded Workspace Worker build (deployment cb77a331-c4f1-4163-94a9-aac35d17a8ed) whose /api/build-info proxied to web',
      },
    },
  ],
};

export const SATELLITE_WORKERS = Object.freeze(
  Object.fromEntries(
    Object.keys(apps).map((app) => [app, { worker: `tuturuuu-${app}` }])
  )
);

function envKeyPrefix(app) {
  return app.replace(/-/gu, '_').toUpperCase();
}

function validateWorkersDevProbeOrigin(raw, worker) {
  const value = String(raw ?? '').trim();
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`Invalid SATELLITE_PROBE_ORIGIN for ${worker}`);
  }
  const labels = url.hostname.split('.');
  const workerLabel = labels[0] ?? '';
  const subdomain = labels[1] ?? '';
  const suffix = `-${worker}`;
  const matchesWorker =
    workerLabel === worker ||
    (workerLabel.endsWith(suffix) &&
      PREVIEW_HEX_PREFIX.test(workerLabel.slice(0, -suffix.length)));
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.port ||
    url.pathname !== '/' ||
    url.search ||
    url.hash ||
    labels.length !== 4 ||
    labels[2] !== 'workers' ||
    labels[3] !== 'dev' ||
    !WORKERS_DEV_SUBDOMAIN.test(subdomain) ||
    !matchesWorker
  ) {
    throw new Error(
      `SATELLITE_PROBE_ORIGIN must be the HTTPS workers.dev or version-preview origin for ${worker}`
    );
  }
  return url.origin;
}

function resolveSatelliteOrigins(app, worker, apexBase, { env, mountedBases }) {
  if (!apexBase) return [`https://${app}.tuturuuu.com`];
  const bases = mountedBases ?? committedMountBases(readCommittedConfig());
  if (bases.includes(apexBase)) {
    return [`https://tuturuuu.com${apexBase}`];
  }
  if (app === 'playground') return [];
  const probeOrigin = env?.SATELLITE_PROBE_ORIGIN?.trim();
  if (probeOrigin) {
    return [validateWorkersDevProbeOrigin(probeOrigin, worker)];
  }
  const subdomain = env?.SATELLITE_WORKERS_DEV_SUBDOMAIN?.trim();
  if (subdomain) {
    assert.match(
      subdomain,
      WORKERS_DEV_SUBDOMAIN,
      'Invalid SATELLITE_WORKERS_DEV_SUBDOMAIN'
    );
    return [`https://${worker}.${subdomain}.workers.dev`];
  }
  return [];
}

/**
 * The selected satellites the production publication policy admits. A
 * single-app dispatch of a held satellite refuses here, before any build job
 * or coordinator claim; an app=all round logs and leaves it out.
 */
export function admittedSatellites(selected, app, holdFor) {
  const held = selected.filter((name) => holdFor(name));
  assert.ok(
    app === 'all' || held.length === 0,
    `${app} is held by the production publication policy: ${holdFor(app)}`
  );
  for (const name of held) console.log(`held: ${name} ${holdFor(name)}`);
  return selected.filter((name) => !held.includes(name));
}

/**
 * The selected satellites that have a verification origin. A single-app
 * dispatch of a satellite without one refuses here, before any build job or
 * coordinator claim; an app=all round leaves it out.
 */
export function publishableSatellites(selected, app, options = {}) {
  if (app === 'all')
    selected = selected.filter((name) => name !== 'playground');
  const unverifiable = selected.filter(
    (name) => satelliteConfig(name, options).origins.length === 0
  );
  assert.ok(
    app === 'all' || unverifiable.length === 0,
    `No verification origin configured for unmounted ${app}; it publishes once the gateway mounts its apex base`
  );
  for (const name of unverifiable)
    console.log(
      `held: ${name} has no verification origin until its apex mount`
    );
  return selected.filter((name) => !unverifiable.includes(name));
}

export function satelliteConfig(app, options = {}) {
  assert.ok(
    Object.hasOwn(apps, app),
    'No hosted satellite publisher for this app'
  );
  const [artifactPrefix, archive, profile, meta = {}] = apps[app];
  const worker = meta.worker ?? `tuturuuu-${app}`;
  const envPrefix = envKeyPrefix(app);
  const artifactSuffix = meta.artifactSuffix ?? '';
  return {
    worker,
    archive,
    ...(meta.keepsPreviousAssets ? { keepsPreviousAssets: true } : {}),
    artifact: (sha) => `${artifactPrefix}-${sha}${artifactSuffix}`,
    origins:
      meta.origins ??
      resolveSatelliteOrigins(app, worker, meta.apexBase, {
        env: options.env ?? process.env,
        mountedBases: options.mountedBases,
      }),
    probes: meta.probes ?? [''],
    ...(meta.expectedProbes ? { expectedProbes: meta.expectedProbes } : {}),
    ...(meta.handUploadedBaseline
      ? { handUploadedBaseline: meta.handUploadedBaseline }
      : {}),
    restore: {
      script: `scripts/ci/${app}-native-artifact.py`,
      profile,
      env: (sha) => ({
        [`${envPrefix}_SOURCE_SHA`]: sha,
        CUTOVER_ARTIFACT_PROFILE: 'production',
        [`VITE_${envPrefix}_NATIVE_PROFILE`]: 'production',
      }),
    },
  };
}

export function admittedSource(env) {
  assert.equal(env.GITHUB_EVENT_NAME, 'workflow_dispatch');
  const independent = env.INDEPENDENT_RELEASE === 'true';
  if (env.APP === 'playground') {
    assert.ok(
      independent && env.GITHUB_REF === 'refs/heads/main',
      'Playground requires a main release dispatch'
    );
  }
  const tag = independent ? parseReleaseTagRef(env.GITHUB_REF) : null;
  if (independent) {
    assert.ok(
      env.GITHUB_REF === 'refs/heads/main' || tag !== null,
      'Independent satellite release requires refs/heads/main or refs/tags/release/<app>/<sha12>'
    );
  } else {
    assert.equal(env.GITHUB_REF, 'refs/heads/production');
  }
  assert.ok(
    independent ? !env.EXPECTED_SHA : !env.SOURCE_SHA,
    'Choose one release source'
  );
  const sha = independent ? env.SOURCE_SHA : env.EXPECTED_SHA;
  assert.match(sha ?? '', SHA);
  assert.equal(env.GITHUB_SHA, sha, 'Release pin differs from dispatch');
  if (tag) {
    assert.ok(
      sha.startsWith(tag.sha12),
      'Release tag SHA prefix differs from source'
    );
    assert.ok(
      env.APP && env.APP !== 'all',
      'Release tag dispatch requires a single app, not app=all'
    );
    assert.equal(
      tag.scope,
      env.APP,
      `Release tag scope '${tag.scope}' does not match app '${env.APP}'`
    );
  }
  return sha;
}

export async function checkCurrentProduction(
  env,
  fetcher = fetch,
  { head, git, previousMainHead, sleep, now } = {}
) {
  // One deadline for every GitHub read and pause of this call.
  const deadlineAt = githubDeadline(now ?? Date.now);
  const sha = admittedSource(env);
  if (head !== undefined) {
    assert.equal(head, sha, 'Checkout differs from the release dispatch');
  } else if (git !== undefined || env.GITHUB_ACTIONS === 'true') {
    const actualHead = (
      git ?? ((args) => execFileSync('git', args, { encoding: 'utf8' }))
    )(['rev-parse', 'HEAD']).trim();
    assert.equal(actualHead, sha, 'Checkout differs from the release dispatch');
  }
  assert.ok(env.GITHUB_TOKEN, 'GitHub read token is required');
  const branch = env.INDEPENDENT_RELEASE === 'true' ? 'main' : 'production';
  assert.equal(env.GITHUB_REPOSITORY, 'tutur3u/platform');
  const githubGet = (path, label) =>
    githubRead(
      fetcher,
      `https://api.github.com/repos/${env.GITHUB_REPOSITORY}/${path}`,
      {
        headers: {
          authorization: `Bearer ${env.GITHUB_TOKEN}`,
          accept: 'application/vnd.github+json',
        },
        redirect: 'error',
        cache: 'no-store',
      },
      label,
      { ...(sleep && { sleep }), ...(now && { now }), deadlineAt }
    );
  const tag = branch === 'main' ? parseReleaseTagRef(env.GITHUB_REF) : null;
  if (tag) {
    const tagRef = await githubGet(
      `git/ref/tags/${tag.tagName}`,
      'Cannot read the release tag ref'
    );
    assert.equal(tagRef?.ref, env.GITHUB_REF, 'Release tag ref mismatch');
    let object = tagRef?.object;
    let resolved = null;
    for (let hop = 0; hop < 3; hop++) {
      if (object?.type === 'commit' && SHA.test(object?.sha ?? '')) {
        resolved = object.sha;
        break;
      }
      assert.ok(
        object?.type === 'tag' && SHA.test(object?.sha ?? ''),
        'Release tag object is invalid'
      );
      const peeled = await githubGet(
        `git/tags/${object.sha}`,
        'Cannot peel annotated release tag'
      );
      object = peeled?.object;
    }
    assert.equal(resolved, sha, 'Release tag commit differs from source');
  }
  const { ref, object } = await githubGet(
    `git/ref/heads/${branch}`,
    'Cannot read the current production ref'
  );
  assert.equal(ref, `refs/heads/${branch}`);
  assert.match(object?.sha ?? '', SHA, 'Invalid branch head SHA');
  if (branch === 'production') {
    assert.equal(object.sha, sha, 'Production advanced after dispatch');
    return { sha, mainHead: object.sha };
  }
  const mainHead = object.sha;
  const assertAncestor = async (base, target, message) => {
    if (base === target) return;
    const data = await githubGet(
      `compare/${base}...${target}?per_page=1&page=2`,
      'Cannot compare against refs/heads/main'
    );
    assertGitHubCompareAncestor(data, base, target, message);
  };
  await assertAncestor(
    sha,
    mainHead,
    'Source is not reachable from refs/heads/main'
  );
  // Every main head seen since dispatch (carried from plan and from this
  // runner's pin file) must still be an ancestor of the current head.
  const priors = new Set(readObservedMainHeads(env));
  if (previousMainHead) {
    assert.match(previousMainHead, SHA, 'Recorded main head is invalid');
    priors.add(previousMainHead);
  }
  for (const prior of priors) {
    await assertAncestor(prior, mainHead, 'Main was rewritten after dispatch');
  }
  writeObservedMainHead(env, mainHead);
  return { sha, mainHead };
}

export function assertOutputIdentity(output, config, sha) {
  assert.equal(
    output.worker,
    config.worker,
    'Build Output targets another Worker'
  );
  assert.equal(
    output.sourceWorker,
    config.worker,
    'Emitted config targets another Worker'
  );
  assert.equal(output.sourceSha, sha, 'Build Output is from another source');
}

async function archiveDigest(path) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest('hex');
}

function gitAncestor(ancestor, descendant) {
  try {
    execFileSync('git', ['merge-base', '--is-ancestor', ancestor, descendant], {
      stdio: 'ignore',
    });
    return true;
  } catch {
    return false;
  }
}

async function fence(
  env,
  { intent, recovery = false, fetcher = fetch, checkLease = execFileSync } = {}
) {
  assert.equal(
    env.SATELLITE_TOKEN_SCOPE,
    env.APP,
    'The app token scope is not confirmed'
  );
  assert.equal(
    env.DEPLOY_COORDINATOR_MODE,
    'enforce',
    'A live stop fence is required'
  );
  assert.equal(
    env.SERVING_WORKERS_PUBLICATION,
    'enabled',
    'Satellite publication is disabled'
  );
  if (recovery) admittedSource(env);
  else await checkCurrentProduction(env, fetcher);
  const coordinatorEnv = { ...env };
  delete coordinatorEnv.CLOUDFLARE_API_TOKEN;
  checkLease(
    process.execPath,
    ['scripts/ci/deploy-coordinator-client.mjs', 'check'],
    {
      env: {
        ...coordinatorEnv,
        ...(recovery && { DC_RECOVERY: 'true' }),
        DC_SATELLITE_WRITE: intent ? JSON.stringify(intent) : '',
      },
      stdio: 'inherit',
      timeout: 30_000,
    }
  );
}

export function satelliteReleaseFences(env, dependencies = {}) {
  return {
    checkAdmission: (intent) => fence(env, { ...dependencies, intent }),
    checkRecovery: (intent) =>
      fence(env, { ...dependencies, intent, recovery: true }),
  };
}

// The guarded upload for one satellite: the cf publisher runs behind the
// upload gate, and a failed upload records whether it provably serves nothing
// before the failure propagates.
export function satelliteUploadGate(
  env,
  config,
  {
    outDir,
    receiptPath,
    execute = executeGatedPublisher,
    prepare = prepareUpload,
  } = {}
) {
  return async (
    args,
    { before, serving, record, fence: check, verifyDeployment }
  ) => {
    await prepare(config, { outDir, receiptPath, serving, env, record });
    const stdout = await execute(
      process.execPath,
      ['scripts/ci/void-cf-publisher.mjs', ...args],
      env,
      {
        account: env.CLOUDFLARE_ACCOUNT_ID,
        worker: config.worker,
        token: env.CLOUDFLARE_API_TOKEN,
        verifyDeployment,
        record,
        revalidate: () => check(),
        reserve: async (operation) => {
          const intent = {
            operation,
            requestId: randomUUID(),
            baselineVersion: serving,
            expectedDeployment: before.id,
          };
          record('pending-write', intent);
          await check(intent);
        },
      }
    ).catch(async (error) => {
      await proveUploadNotServing({
        verifyDeployment,
        record,
        deployment: before.id,
      });
      throw error;
    });
    return JSON.parse(stdout.trim().split('\n').at(-1));
  };
}

async function main(mode, env) {
  const app = env.APP;
  const sha = admittedSource(env);
  if (mode === 'fence') return fence(env);
  if (mode === 'plan') {
    const { productionPublicationHold } =
      await import('./production-publication-policy.ts');
    const selected = admittedSatellites(
      publishableSatellites(app === 'all' ? Object.keys(apps) : [app], app, {
        env,
      }),
      app,
      (name) => productionPublicationHold(`${name}-cloudflare.yaml`)
    );
    const { mainHead } = await checkCurrentProduction(env);
    if (env.INDEPENDENT_RELEASE === 'true') {
      assert.equal(
        selected.length,
        1,
        'Independent release requires one satellite'
      );
      requireAppReleaseCi({ appDir: `apps/${app}`, source: sha });
    }
    const matrix = selected.map((name) => ({
      app: name,
      token_key: envKeyPrefix(name),
    }));
    appendFileSync(
      env.GITHUB_OUTPUT,
      `apps=${JSON.stringify(selected)}\nmatrix=${JSON.stringify(matrix)}\n`
    );
    if (env.INDEPENDENT_RELEASE === 'true')
      writeMainHeadOutput(mainHead, env.GITHUB_OUTPUT);

    return;
  }
  const config = satelliteConfig(app, { env });
  if (mode === 'artifact') {
    appendFileSync(env.GITHUB_OUTPUT, `artifact=${config.artifact(sha)}\n`);
    return;
  }
  const artifactDir = join(env.RUNNER_TEMP, 'satellite-artifact');
  const outDir = join(env.RUNNER_TEMP, 'satellite-cf');
  if (mode === 'restore') {
    restore(app, sha, artifactDir, outDir, undefined, config);
    return;
  }
  assert.equal(mode, 'publish');
  assert.ok(
    config.origins.length > 0,
    `No verification origin configured for unmounted ${app}; set SATELLITE_PROBE_ORIGIN or SATELLITE_WORKERS_DEV_SUBDOMAIN`
  );
  const artifactSha = JSON.parse(
    readFileSync(join(outDir, 'void-cf-receipt.json'), 'utf8')
  );
  assertOutputIdentity(artifactSha, config, sha);
  const digest = await archiveDigest(join(artifactDir, config.archive));
  const receiptPath = join(env.RUNNER_TEMP, `${app}-serving-publication.json`);
  const { productionPublicationHold } =
    await import('./production-publication-policy.ts');
  await publish(app, sha, outDir, {
    config,
    env,
    requireMatchingOrigin: true,
    hold: productionPublicationHold(`${app}-cloudflare.yaml`),
    ...satelliteReleaseFences(env),
    uploadGate: satelliteUploadGate(env, config, { outDir, receiptPath }),
    guardPublisherWrites: true,
    receiptPath,
    artifact: { name: config.artifact(sha), sha256: digest },
    run: publicationRun(env),
    isAncestor: gitAncestor,
  });
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  await main(process.argv[2], process.env);
}
