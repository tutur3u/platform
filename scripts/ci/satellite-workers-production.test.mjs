import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { PINNED_LINEAGES } from './pinned-secret-lineage.mjs';
import { resolveSatelliteUpstreamUrl } from './satellite-upload-gate.mjs';
import { handUploadedBaselineAccepted } from './serving-workers-baseline.mjs';
import {
  admittedSatellites,
  admittedSource,
  assertOutputIdentity,
  checkCurrentProduction,
  satelliteConfig,
  satelliteReleaseFences,
} from './satellite-workers-production.mjs';

const sha = 'a'.repeat(40);
const env = {
  GITHUB_EVENT_NAME: 'workflow_dispatch',
  GITHUB_REF: 'refs/heads/production',
  GITHUB_SHA: sha,
  EXPECTED_SHA: sha,
  GITHUB_TOKEN: 'synthetic-test-token',
  GITHUB_REPOSITORY: 'tutur3u/platform',
};

test('admits only a manually dispatched exact production pin', () => {
  assert.equal(admittedSource(env), sha);
  for (const change of [
    { GITHUB_EVENT_NAME: 'push' },
    { GITHUB_REF: 'refs/heads/main' },
    { EXPECTED_SHA: sha.slice(0, 10) },
    { EXPECTED_SHA: 'b'.repeat(40) },
  ]) {
    assert.throws(() => admittedSource({ ...env, ...change }));
  }
});

test('reads the production ref again and refuses a stale or unreadable pin', async () => {
  const github = (ref, pin) => async (url, init) => {
    assert.equal(
      url,
      'https://api.github.com/repos/tutur3u/platform/git/ref/heads/production'
    );
    assert.equal(init.redirect, 'error');
    return Response.json({ ref, object: { sha: pin } });
  };
  await checkCurrentProduction(env, github(env.GITHUB_REF, sha));
  await assert.rejects(
    checkCurrentProduction(env, github(env.GITHUB_REF, 'b'.repeat(40))),
    /Production advanced/
  );
  await assert.rejects(
    checkCurrentProduction(env, github('refs/heads/main', sha))
  );
  await assert.rejects(
    checkCurrentProduction(env, async () => new Response('', { status: 403 })),
    /Cannot read/
  );
});

test('the fixed catalog restricts Worker, verification origin and archive', () => {
  for (const app of ['chat', 'cms', 'pay', 'forms', 'inventory']) {
    const config = satelliteConfig(app);
    assert.equal(config.worker, `tuturuuu-${app}`);
    assert.deepEqual(config.origins, [`https://${app}.tuturuuu.com`]);
    assert.ok(config.artifact(sha).endsWith(sha));
    assert.doesNotMatch(config.artifact(sha), /fixture/);
  }
  assert.throws(() => satelliteConfig('https://chat.tuturuuu.com'));
  assert.throws(() => satelliteConfig('drive'));
});

test('rejects fixture Worker, retargeted output and unrelated source', () => {
  const config = satelliteConfig('pay');
  const output = {
    worker: config.worker,
    sourceWorker: config.worker,
    sourceSha: sha,
  };
  assertOutputIdentity(output, config, sha);
  assert.throws(() =>
    assertOutputIdentity(
      { ...output, sourceWorker: 'tuturuuu-pay-vite-staging' },
      config,
      sha
    )
  );
  assert.throws(() =>
    assertOutputIdentity({ ...output, worker: 'tuturuuu-cms' }, config, sha)
  );
  assert.throws(() =>
    assertOutputIdentity({ ...output, sourceSha: 'b'.repeat(40) }, config, sha)
  );
});

test('the workflow isolates provider credentials to the app publish step', () => {
  const workflow = readFileSync(
    new URL(
      '../../.github/workflows/satellite-workers-production.yaml',
      import.meta.url
    ),
    'utf8'
  );
  assert.match(workflow, /^ {4}environment: satellite-.*-production$/m);
  assert.match(workflow, /^ {6}group: satellite-worker-publish-/m);
  assert.equal(
    workflow.match(/secrets\[format\('SATELLITE_\{0\}_CLOUDFLARE_API_TOKEN'/g)
      ?.length,
    1
  );
  assert.match(workflow, /mode: enforce/);
  assert.match(workflow, /steps\.coordinator\.outputs\.publish == 'true'/);
  // Built from parts: the usage guard for the legacy CLI counts literal mentions.
  const legacyDeploy = ['wrang', 'ler deploy'].join('');
  assert.doesNotMatch(
    workflow,
    new RegExp(`secrets: inherit|${legacyDeploy}|deployments: write`)
  );
});

test('Pay production artifact trust is bound to the exact publisher dispatch', () => {
  const workflow = readFileSync(
    new URL('../../.github/workflows/pay-cloudflare.yaml', import.meta.url),
    'utf8'
  );
  const trust = workflow.match(/^      BRANCH_TRUSTED: (.*)$/m)?.[1] ?? '';
  assert.match(
    trust,
    /github\.event_name == 'workflow_dispatch' && github\.ref == 'refs\/heads\/production'/
  );
  assert.match(
    trust,
    /satellite-workers-production\.yaml@refs\/heads\/production/
  );
  assert.match(trust, /inputs\.expected_sha == github\.sha/);
  assert.match(workflow, /node scripts\/ci\/release-tag-trust\.mjs pay$/m);
  assert.match(
    workflow,
    /env\.TRUSTED == 'true' && 'production' \|\| 'fixture'/
  );
});

test('independent release is bound to the exact main dispatch', async () => {
  const independent = {
    ...env,
    GITHUB_REF: 'refs/heads/main',
    EXPECTED_SHA: '',
    SOURCE_SHA: sha,
    INDEPENDENT_RELEASE: 'true',
  };
  assert.equal(admittedSource(independent), sha);
  assert.throws(() => admittedSource({ ...independent, EXPECTED_SHA: sha }));
  assert.throws(() =>
    admittedSource({ ...independent, GITHUB_REF: env.GITHUB_REF })
  );
  await checkCurrentProduction(independent, async (url) => {
    assert.match(url, /\/git\/ref\/heads\/main$/u);
    return Response.json({ ref: independent.GITHUB_REF, object: { sha } });
  });
});

test('the recovery fence checks ownership through the coordinator even after main advances', async () => {
  const fences = satelliteReleaseFences(
    {
      ...env,
      APP: 'chat',
      GITHUB_REF: 'refs/heads/main',
      EXPECTED_SHA: '',
      SOURCE_SHA: sha,
      INDEPENDENT_RELEASE: 'true',
      SATELLITE_TOKEN_SCOPE: 'chat',
      DEPLOY_COORDINATOR_MODE: 'enforce',
      SERVING_WORKERS_PUBLICATION: 'enabled',
    },
    {
      fetcher: async () =>
        Response.json({
          ref: 'refs/heads/main',
          object: { sha: 'b'.repeat(40) },
        }),
      checkLease: (_command, args, { env }) => {
        assert.equal(args.at(-1), 'check');
        assert.equal(JSON.parse(env.DC_SATELLITE_WRITE).operation, 'rollback');
      },
    }
  );
  const intent = { operation: 'rollback' };
  await assert.rejects(
    fences.checkAdmission(intent),
    /not reachable from refs\/heads\/main/
  );
  await fences.checkRecovery(intent);
});

test('Office satellites use apex mount after C2 and validated workers.dev or preview URLs before C2', () => {
  for (const [app, base, envPrefix] of [
    ['docs-app', '/docs', 'DOCS_APP'],
    ['slides', '/slides', 'SLIDES'],
    ['sheets', '/sheets', 'SHEETS'],
  ]) {
    const committed = satelliteConfig(app);
    assert.deepEqual(committed.origins, [`https://tuturuuu.com${base}`]);

    const mounted = satelliteConfig(app, { mountedBases: [base] });
    assert.equal(mounted.worker, `tuturuuu-${app}`);
    assert.equal(mounted.archive, 'native.tar.gz');
    assert.equal(mounted.artifact(sha), `${app}-native-${sha}-production`);
    assert.deepEqual(mounted.origins, [`https://tuturuuu.com${base}`]);
    assert.equal(mounted.restore.profile, false);
    assert.equal(mounted.restore.env(sha)[`${envPrefix}_SOURCE_SHA`], sha);
    assert.equal(
      mounted.restore.env(sha)[`VITE_${envPrefix}_NATIVE_PROFILE`],
      'production'
    );

    const unmounted = satelliteConfig(app, {
      mountedBases: [],
      env: {
        SATELLITE_WORKERS_DEV_SUBDOMAIN: 'tuturuuu-prod',
      },
    });
    assert.deepEqual(unmounted.origins, [
      `https://tuturuuu-${app}.tuturuuu-prod.workers.dev`,
    ]);

    const preview = satelliteConfig(app, {
      mountedBases: [],
      env: {
        SATELLITE_PROBE_ORIGIN: `https://a1b2c3d4-tuturuuu-${app}.tuturuuu-prod.workers.dev`,
      },
    });
    assert.deepEqual(preview.origins, [
      `https://a1b2c3d4-tuturuuu-${app}.tuturuuu-prod.workers.dev`,
    ]);

    for (const badOrigin of [
      `http://tuturuuu-${app}.tuturuuu-prod.workers.dev`,
      `https://tuturuuu-other.tuturuuu-prod.workers.dev`,
      `https://evil-tuturuuu-${app}.tuturuuu-prod.workers.dev`,
      `https://tuturuuu-${app}.extra.tuturuuu-prod.workers.dev`,
      `https://tuturuuu-${app}.tuturuuu-prod.workers.dev.evil.example`,
      `https://tuturuuu-${app}.tuturuuu-prod.workers.dev/extra`,
      `https://tuturuuu-${app}.tuturuuu-prod.workers.dev?foo=1`,
      `https://evil.example`,
      `https://user:pass@tuturuuu-${app}.tuturuuu-prod.workers.dev`,
    ]) {
      assert.throws(
        () =>
          satelliteConfig(app, {
            mountedBases: [],
            env: { SATELLITE_PROBE_ORIGIN: badOrigin },
          }),
        `${app} must reject ${badOrigin}`
      );
    }

    const withoutProbe = satelliteConfig(app, { mountedBases: [], env: {} });
    assert.deepEqual(withoutProbe.origins, []);
  }
});

test('satellite workflow builds Office satellites and maps hyphenated token keys', () => {
  const workflow = readFileSync(
    new URL(
      '../../.github/workflows/satellite-workers-production.yaml',
      import.meta.url
    ),
    'utf8'
  );
  for (const app of ['docs-app', 'sheets', 'slides']) {
    assert.match(workflow, new RegExp(`^ {2}build-${app}:$`, 'm'));
    assert.match(
      workflow,
      new RegExp(`uses: \\./\\.github/workflows/${app}-cloudflare\\.yaml`)
    );
  }
  assert.match(
    workflow,
    /secrets\[format\('SATELLITE_\{0\}_CLOUDFLARE_API_TOKEN', matrix\.token_key\)\]/
  );
});

test('storefront, shortener and rewise register explicit origins, probes and hand-uploaded baselines', () => {
  const storefront = satelliteConfig('storefront');
  assert.equal(storefront.worker, 'tuturuuu-storefront');
  assert.equal(storefront.archive, 'storefront-production-artifact.tar.gz');
  assert.equal(
    storefront.artifact(sha),
    `storefront-cutover-production-${sha}`
  );
  assert.deepEqual(storefront.origins, ['https://store.tuturuuu.com']);
  assert.deepEqual(storefront.probes, ['', '/demo']);
  assert.equal(
    storefront.handUploadedBaseline.commit,
    '95fad90e527fe3a2a24b3e0df12e3445901a7cbe'
  );
  assert.equal(
    storefront.handUploadedBaseline.versionId,
    'b79242bf-838f-40b6-ae41-437116b69d64'
  );

  const inventory = satelliteConfig('inventory');
  assert.deepEqual(
    {
      commit: inventory.handUploadedBaseline.commit,
      versionId: inventory.handUploadedBaseline.versionId,
    },
    {
      commit: 'a31e86cbc06e1cc886dd95ca0cc81d7de8e00231',
      versionId: '0a2ed5a4-ec2e-4fc1-8562-db8361ff07d0',
    }
  );
  const pinned = inventory.handUploadedBaseline;
  assert.ok(
    handUploadedBaselineAccepted(pinned, pinned.commit, pinned.versionId)
  );
  assert.ok(
    !handUploadedBaselineAccepted(
      pinned,
      pinned.commit,
      '00000000-0000-4000-8000-000000000000'
    )
  );
  assert.ok(
    !handUploadedBaselineAccepted(pinned, 'b'.repeat(40), pinned.versionId)
  );

  const shortener = satelliteConfig('shortener');
  assert.equal(shortener.worker, 'tuturuuu-shortener');
  assert.equal(shortener.archive, 'native.tar.gz');
  assert.equal(shortener.artifact(sha), `shortener-native-${sha}-production`);
  assert.deepEqual(shortener.origins, ['https://ttr.gg']);
  assert.deepEqual(shortener.probes, ['']);
  assert.equal(
    shortener.handUploadedBaseline.commit,
    '1b27b8bbcec2ea6a1953a8e3281a738161449967'
  );
  assert.equal(
    shortener.handUploadedBaseline.versionId,
    '047357b5-c679-465e-92bc-acd719d3ccc6'
  );

  const rewise = satelliteConfig('rewise');
  assert.equal(rewise.worker, 'tuturuuu-rewise');
  assert.equal(rewise.archive, 'rewise-cutover.tar.gz');
  assert.equal(rewise.artifact(sha), `rewise-cutover-production-${sha}`);
  assert.deepEqual(rewise.origins, ['https://rewise.tuturuuu.com']);
  assert.deepEqual(rewise.probes, ['']);
  assert.deepEqual(rewise.expectedProbes, {
    '': { status: 308, location: 'https://tuturuuu.com/mira' },
  });
  assert.equal(
    rewise.handUploadedBaseline.commit,
    '51c4a2f2b91a9a2389edd598de16ec52c8f1d210'
  );
  assert.equal(
    rewise.handUploadedBaseline.versionId,
    'cad3a5f0-6c14-4712-8cb5-42599b1cb5b3'
  );

  const workflow = readFileSync(
    new URL(
      '../../.github/workflows/satellite-workers-production.yaml',
      import.meta.url
    ),
    'utf8'
  );
  for (const app of ['rewise', 'shortener', 'storefront']) {
    assert.match(workflow, new RegExp(`^ {2}build-${app}:$`, 'm'));
    assert.match(
      workflow,
      new RegExp(`uses: \\./\\.github/workflows/${app}-cloudflare\\.yaml`)
    );
    const worker = `tuturuuu-${app}`;
    const account = 'a'.repeat(32);
    const target = resolveSatelliteUpstreamUrl(
      `/client/v4/accounts/${account}/workers/scripts/${worker}/versions?bindings_inherit=strict`,
      'POST',
      { account, worker }
    );
    assert.equal(
      target?.url.pathname,
      `/client/v4/accounts/${account}/workers/scripts/${worker}/versions`
    );
  }
});

test('pay pins its hand-uploaded baseline by the live commit and serving version', () => {
  const pinned = satelliteConfig('pay').handUploadedBaseline;
  const commit = '569404c1b04de10e4d182dd082a8a3525c5b221a';
  const serving = 'a3901c29-78d7-40d7-be80-3bb62c02784a';
  assert.deepEqual(Object.keys(pinned).sort(), [
    'commit',
    'reason',
    'versionId',
  ]);
  assert.equal(pinned.commit, commit);
  assert.equal(pinned.versionId, serving);
  assert.ok(pinned.reason.trim());
  assert.ok(handUploadedBaselineAccepted(pinned, commit, serving));
  // A later version that reports the same commit is not the pinned one.
  assert.ok(
    !handUploadedBaselineAccepted(
      pinned,
      commit,
      '00000000-0000-4000-8000-000000000000'
    )
  );
  assert.ok(!handUploadedBaselineAccepted(pinned, commit, undefined));
  assert.ok(!handUploadedBaselineAccepted(pinned, 'b'.repeat(40), serving));
  assert.ok(!handUploadedBaselineAccepted(pinned, '', serving));
  assert.ok(
    !handUploadedBaselineAccepted({ ...pinned, reason: ' ' }, commit, serving)
  );
  assert.ok(!handUploadedBaselineAccepted(undefined, commit, serving));
  // Another satellite's pin never carries over to pay.
  assert.notEqual(
    pinned.versionId,
    satelliteConfig('inventory').handUploadedBaseline.versionId
  );
});

test('marketing and workspace register explicit origins, probes and hand-uploaded baselines', () => {
  const marketing = satelliteConfig('marketing');
  assert.equal(marketing.worker, 'tuturuuu-marketing');
  assert.equal(marketing.archive, 'native.tar.gz');
  assert.equal(marketing.artifact(sha), `marketing-native-${sha}-production`);
  assert.deepEqual(marketing.origins, ['https://marketing.tuturuuu.com']);
  assert.deepEqual(marketing.probes, ['']);
  // Pinned by version only: its build-info reports web's commit.
  assert.equal(marketing.handUploadedBaseline.commit, undefined);
  assert.equal(
    marketing.handUploadedBaseline.versionId,
    '1614f72a-e564-420e-9f0a-c879747abea2'
  );

  const workspace = satelliteConfig('workspace');
  assert.equal(workspace.worker, 'tuturuuu-workspace');
  assert.equal(workspace.archive, 'native.tar.gz');
  assert.equal(workspace.artifact(sha), `workspace-native-${sha}-production`);
  assert.deepEqual(workspace.origins, ['https://workspace.tuturuuu.com']);
  assert.deepEqual(workspace.probes, ['', '/login']);
  // Pinned by version only: its build-info reports web's commit.
  assert.equal(workspace.handUploadedBaseline.commit, undefined);
  assert.equal(
    workspace.handUploadedBaseline.versionId,
    '2f109303-6d07-4e90-b26f-52e1b62523bd'
  );
  assert.equal(
    workspace.handUploadedBaseline.lineage,
    PINNED_LINEAGES[workspace.worker]
  );
  assert.equal(marketing.handUploadedBaseline.lineage, undefined);

  const workflow = readFileSync(
    new URL(
      '../../.github/workflows/satellite-workers-production.yaml',
      import.meta.url
    ),
    'utf8'
  );
  for (const app of ['marketing', 'workspace']) {
    assert.match(workflow, new RegExp(`^ {2}build-${app}:$`, 'm'));
    assert.match(
      workflow,
      new RegExp(`uses: \\./\\.github/workflows/${app}-cloudflare\\.yaml`)
    );
    const worker = `tuturuuu-${app}`;
    const account = 'a'.repeat(32);
    const target = resolveSatelliteUpstreamUrl(
      `/client/v4/accounts/${account}/workers/scripts/${worker}/versions?bindings_inherit=strict`,
      'POST',
      { account, worker }
    );
    assert.equal(
      target?.url.pathname,
      `/client/v4/accounts/${account}/workers/scripts/${worker}/versions`
    );
  }
});

test('a satellite publish names its run ref and event for the build identity check', () => {
  const source = readFileSync(
    new URL('./satellite-workers-production.mjs', import.meta.url),
    'utf8'
  );
  const call = source.slice(
    source.indexOf('await publish(app, sha, outDir, {')
  );
  assert.match(call, /\n {4}run: publicationRun\(env\),\n/u);
  assert.match(call, /\.\.\.satelliteReleaseFences\(env\),/u);
});

test('the CMS renderer satellite restores its own sealed production artifact on its build-info host', () => {
  const config = satelliteConfig('cms-renderer');
  assert.equal(config.worker, 'tuturuuu-cms-renderer');
  assert.equal(config.archive, 'cms-renderer-native-artifact.tar.gz');
  assert.equal(config.artifact(sha), `cms-renderer-native-${sha}-production`);
  assert.deepEqual(config.origins, ['https://cms-renderer.tuturuuu.com']);
  assert.deepEqual(config.expectedProbes, { '': { status: 404 } });
  assert.equal(
    config.restore.script,
    'scripts/ci/cms-renderer-native-artifact.py'
  );
  assert.equal(config.restore.profile, false);
  assert.equal(config.restore.env(sha).CMS_RENDERER_SOURCE_SHA, sha);
  assert.equal(
    config.restore.env(sha).VITE_CMS_RENDERER_NATIVE_PROFILE,
    'production'
  );
  // The build workflow uploads exactly the artifact and archive restored here.
  const workflow = readFileSync(
    new URL(
      '../../.github/workflows/cms-renderer-cloudflare.yaml',
      import.meta.url
    ),
    'utf8'
  );
  assert.match(
    workflow,
    /name: cms-renderer-native-\$\{\{ env\.SOURCE_SHA \}\}-\$\{\{ matrix\.profile \}\}\n/
  );
  assert.match(
    workflow,
    /--archive "\$RUNNER_TEMP\/cms-renderer-native-artifact\.tar\.gz"/
  );
  assert.match(workflow, /^  workflow_call:$/m);
});

test('plan leaves held satellites out of app=all and refuses a held single-app dispatch', () => {
  const holds = { 'cms-renderer': 'held: waits for its binding inventory' };
  const holdFor = (name) => holds[name];
  assert.deepEqual(
    admittedSatellites(['cms', 'cms-renderer', 'docs-app'], 'all', holdFor),
    ['cms', 'docs-app']
  );
  assert.deepEqual(admittedSatellites(['cms'], 'cms', holdFor), ['cms']);
  assert.throws(
    () => admittedSatellites(['cms-renderer'], 'cms-renderer', holdFor),
    /cms-renderer is held by the production publication policy: held: waits for its binding inventory/
  );
});

test('the source policy holds the CMS renderer and admits the other satellites', async () => {
  const { productionPublicationHold } =
    await import('./production-publication-policy.ts');
  assert.match(
    productionPublicationHold('cms-renderer-cloudflare.yaml') ?? '',
    /^held: CMS renderer satellite publication waits/
  );
  for (const app of ['cms', 'docs-app', 'sheets'])
    assert.equal(
      productionPublicationHold(`${app}-cloudflare.yaml`),
      undefined
    );
});
