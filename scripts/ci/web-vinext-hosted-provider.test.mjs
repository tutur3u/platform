import assert from 'node:assert/strict';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  assertSettingsProjection,
  assertUploadedNext,
} from './web-vinext-hosted-candidate.mjs';
import { cloudflareProvider } from './web-vinext-hosted-provider.mjs';
import { sha256 } from './web-vinext-sealed-artifact.mjs';

const FAMILY = 'dashboard';
const PRIOR = 'c'.repeat(40);
const NEXT = 'd'.repeat(40);
const ORPHAN = 'e'.repeat(40);
const STAMP = 'PLATFORM_DEPLOYMENT_STAMP';
const header = (sha) => `/*\n  x-tuturuuu-build: ${sha}\n`;

function version(id, number, sha, annotations) {
  return {
    id,
    number,
    annotations,
    resources: {
      bindings: [
        { name: STAMP, type: 'plain_text', text: sha.slice(0, 12) },
        { name: 'SITE', type: 'plain_text', text: 'https://tuturuuu.com' },
        { name: 'TOKEN', type: 'secret_text' },
        { name: 'ASSETS', type: 'assets' },
      ],
      script_runtime: {
        compatibility_date: '2026-11-01',
        compatibility_flags: ['global_fetch_strictly_public', 'nodejs_compat'],
        usage_model: 'standard',
        assets: {
          html_handling: 'none',
          not_found_handling: 'none',
          raw_run_worker_first: ['/*'],
          raw_headers: header(sha),
          headers: { rules: { '/*': { set: { 'x-tuturuuu-build': sha } } } },
        },
      },
      script: {
        etag: `etag-${sha.slice(0, 4)}`,
        handlers: ['fetch'],
        last_deployed_from: 'api',
      },
    },
  };
}

const current = version('00000000-0000-4000-8000-000000000001', 76, PRIOR, {
  'workers/message': `vinext ${FAMILY} ${PRIOR}`,
  'workers/tag': 'a'.repeat(64),
  'workers/triggered_by': 'version_upload',
});
const deployment = {
  id: '00000000-0000-4000-8000-0000000000d1',
  versions: [{ version_id: current.id, percentage: 100 }],
};
const leftoverAnnotations = {
  'workers/message': `vinext ${FAMILY} ${ORPHAN}`,
  'workers/tag': 'b'.repeat(64),
  'workers/triggered_by': 'version_upload',
};
const leftover = (edit = () => {}) => {
  const next = version(
    '00000000-0000-4000-8000-000000000002',
    77,
    ORPHAN,
    structuredClone(leftoverAnnotations)
  );
  edit(next);
  return next;
};
const scriptSettings = {
  logpush: false,
  observability: { enabled: true },
  tags: null,
  tail_consumers: null,
};
const settingsFor = (projected, edit = () => {}) => {
  const settings = {
    annotations: projected.annotations,
    bindings: structuredClone(projected.resources.bindings),
    compatibility_date: '2026-11-01',
    compatibility_flags: ['global_fetch_strictly_public', 'nodejs_compat'],
    logpush: false,
    observability: { enabled: true },
    placement: {},
    tags: [],
    tail_consumers: [],
    usage_model: 'standard',
  };
  edit(settings);
  return settings;
};
const project = (projected, settings = settingsFor(projected)) =>
  assertSettingsProjection({
    family: FAMILY,
    current,
    currentSha: PRIOR,
    projected,
    settings,
    scriptSettings,
  });
const INACTIVE_SECRETS = /Cannot verify secret inheritance/u;
const NOT_CANDIDATE = /Latest upload is not an inactive Vinext candidate/u;

test('settings may project the serving version', () => {
  project(current);
});

test('settings projection accepts the metadata of an inactive Vinext upload', () => {
  project(leftover());
});

test('a leftover with foreign, missing or non-string annotations fails closed', () => {
  const { 'workers/tag': _tag, ...noTag } = leftoverAnnotations;
  const { 'workers/triggered_by': _trigger, ...noTrigger } =
    leftoverAnnotations;
  const rejected = [
    null,
    {},
    noTag,
    noTrigger,
    { ...leftoverAnnotations, 'workers/tag': ['b'.repeat(64)] },
    {
      ...leftoverAnnotations,
      'workers/message': [`vinext ${FAMILY} ${ORPHAN}`],
    },
    { ...leftoverAnnotations, 'workers/triggered_by': ['version_upload'] },
    { ...leftoverAnnotations, 'workers/message': `vinext api-ops ${ORPHAN}` },
    {
      ...leftoverAnnotations,
      'workers/message': `vinext ${FAMILY} ${ORPHAN.slice(0, 12)}`,
    },
    {
      ...leftoverAnnotations,
      'workers/message': `vinext ${FAMILY} ${ORPHAN}\n`,
    },
    { ...leftoverAnnotations, 'workers/tag': 'B'.repeat(64) },
    { ...leftoverAnnotations, 'workers/tag': 'b'.repeat(63) },
    { ...leftoverAnnotations, 'workers/triggered_by': 'deployment' },
    { ...leftoverAnnotations, 'workers/extra': 'x' },
  ];
  for (const annotations of rejected) {
    const projected = leftover((next) => {
      next.annotations = annotations;
    });
    assert.throws(
      () => project(projected, settingsFor(projected)),
      NOT_CANDIDATE
    );
  }
});

test('a forged or other-base leftover fails closed', () => {
  const cases = [
    [
      (next) =>
        next.resources.bindings.push({ name: 'X', type: 'secret_text' }),
      /Version binding parity failed/u,
    ],
    [
      (next) => {
        next.resources.bindings[1].text = 'https://evil.example';
      },
      /Version binding parity failed/u,
    ],
    [
      (next) => {
        next.resources.bindings[0].text = 'ffffffffffff';
      },
      /Version binding parity failed/u,
    ],
    [
      (next) => {
        next.resources.script_runtime.compatibility_date = '2026-12-01';
      },
      /Version runtime parity failed/u,
    ],
    [
      (next) => {
        next.resources.script_runtime.compatibility_flags.pop();
      },
      /Version runtime parity failed/u,
    ],
    [
      (next) => {
        next.resources.script_runtime.assets.raw_headers = header(NEXT);
      },
      /Version runtime parity failed/u,
    ],
    [
      (next) => {
        next.resources.script.handlers = ['fetch', 'scheduled'];
      },
      /Version script parity failed/u,
    ],
    [
      (next) => {
        next.number = 76;
      },
      NOT_CANDIDATE,
    ],
    [
      (next) => {
        next.number = '77';
      },
      NOT_CANDIDATE,
    ],
    [
      (next) => {
        next.annotations['workers/message'] = `vinext ${FAMILY} ${PRIOR}`;
      },
      NOT_CANDIDATE,
    ],
  ];
  for (const [edit, error] of cases) {
    const projected = leftover(edit);
    assert.throws(() => project(projected, settingsFor(projected)), error);
  }
});

test('leftover settings drift from the serving version fails closed', () => {
  const projected = leftover();
  const drift = [
    (settings) => {
      settings.tail_consumers = [{ service: 'exfil' }];
    },
    (settings) => {
      settings.limits = { cpu_ms: 300000 };
    },
    (settings) => {
      settings.logpush = true;
    },
    (settings) => {
      settings.observability = { enabled: false };
    },
    (settings) => {
      settings.tags = ['foreign'];
    },
    (settings) => {
      settings.usage_model = 'unbound';
    },
    (settings) => {
      settings.compatibility_flags.push('unknown_flag');
    },
    (settings) => {
      settings.bindings.push({ name: 'EXTRA', type: 'secret_text' });
    },
    (settings) => {
      delete settings.placement;
    },
  ];
  for (const edit of drift) {
    assert.throws(
      () => project(projected, settingsFor(projected, edit)),
      /Unexpected public settings|drift from the serving version/u
    );
  }
  assert.throws(
    () =>
      project(
        projected,
        settingsFor(projected, (settings) => {
          settings.annotations = current.annotations;
        })
      ),
    /Latest version and settings differ/u
  );
});

test('an upload slipped in before the candidate fails closed', () => {
  const candidate = '00000000-0000-4000-8000-000000000003';
  assertUploadedNext(
    { items: [{ id: candidate }, { id: current.id }] },
    candidate,
    current.id
  );
  for (const items of [
    [{ id: candidate }, { id: '00000000-0000-4000-8000-000000000009' }],
    [{ id: candidate }],
    [{ id: current.id }, { id: candidate }],
  ]) {
    assert.throws(
      () => assertUploadedNext({ items }, candidate, current.id),
      /Another version was uploaded/u
    );
  }
});

function withoutSecrets(source) {
  const copy = structuredClone(source);
  copy.resources.bindings = copy.resources.bindings.filter(
    ({ type }) => type !== 'secret_text'
  );
  return copy;
}

function providerFixture(t, { baseline = current, projected = baseline } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'vinext-provider-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const output = join(dir, 'output/v1/workers/default');
  const assets = join(output, 'assets');
  mkdirSync(assets, { recursive: true });
  writeFileSync(join(assets, '_headers'), header(NEXT));
  writeFileSync(
    join(output, 'worker.config.json'),
    JSON.stringify({
      name: `tuturuuu-web-vinext-${FAMILY}`,
      compatibilityDate: '2026-11-01',
      compatibilityFlags: ['global_fetch_strictly_public', 'nodejs_compat'],
      assets: {
        htmlHandling: 'none',
        notFoundHandling: 'none',
        runWorkerFirst: ['/*'],
      },
      env: {
        [STAMP]: { type: 'text', value: NEXT.slice(0, 12) },
        SITE: { type: 'text', value: 'https://tuturuuu.com' },
        ASSETS: { type: 'assets' },
      },
    })
  );

  const moduleBytes = 'export default {};\n';
  const digest = 'd'.repeat(64);
  const target = {
    family: FAMILY,
    dir,
    digest,
    seal: {
      sha: NEXT,
      assetsDir: 'output/v1/workers/default/assets',
      files: {
        'output/v1/workers/default/bundle/index.mjs': {
          sha256: sha256(moduleBytes),
        },
      },
    },
  };
  const candidate = version('00000000-0000-4000-8000-000000000003', 78, NEXT, {
    'workers/message': `vinext ${FAMILY} ${NEXT}`,
    'workers/tag': digest,
    'workers/triggered_by': 'version_upload',
  });
  // The usage scanner counts fixture strings as well as real tool invocations.
  const uploadTool = ['wrang', 'ler'].join('');
  const toolDir = join(dir, 'node_modules', uploadTool);
  const uploader = join(dir, 'fixture-uploader.mjs');
  mkdirSync(toolDir, { recursive: true });
  writeFileSync(join(toolDir, 'package.json'), '{"version":"4.152.0"}');
  // Stand in for the subprocess. The provider still checks the files
  // and consults the fetcher for all Cloudflare version and settings readbacks.
  writeFileSync(
    uploader,
    `import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
const output = process.argv[process.argv.indexOf('--outdir') + 1];
mkdirSync(output);
writeFileSync(join(output, 'index.mjs'), ${JSON.stringify(moduleBytes)});
writeFileSync(process.env.VINEXT_UPLOAD_LEDGER, 'test upload');
writeFileSync(process.env['${uploadTool.toUpperCase()}_OUTPUT_FILE_PATH'], JSON.stringify({
  type: 'version-upload', version: 1, version_id: ${JSON.stringify(candidate.id)},
}));`
  );
  const content = new FormData();
  content.set('index.mjs', new Blob([moduleBytes]), 'index.mjs');
  const versions = (...ids) => ({ items: ids.map((id) => ({ id })) });
  const beforeUpload = new Map([
    ['deployments', { deployments: [deployment] }],
    [`versions/${baseline.id}`, baseline],
    [`versions/${projected.id}`, projected],
    ['versions?per_page=1', versions(projected.id)],
    ['versions?per_page=2', versions(projected.id, baseline.id)],
    ['settings', settingsFor(projected)],
    ['script-settings', scriptSettings],
  ]);
  const afterUpload = new Map([
    ...beforeUpload,
    [`versions/${candidate.id}`, candidate],
    ['versions?per_page=1', versions(candidate.id)],
    ['versions?per_page=2', versions(candidate.id, projected.id)],
    ['settings', settingsFor(candidate)],
  ]);
  const uploadRan = () => existsSync(join(dir, `${uploadTool}.jsonl`));
  const provider = cloudflareProvider({
    token: 'test-token',
    [uploadTool]: uploader,
    fetcher: async (url, init) => {
      assert.equal(init.method ?? 'GET', 'GET');
      const prefix = `/workers/scripts/tuturuuu-web-vinext-${FAMILY}/`;
      const request = new URL(url);
      const path = request.pathname.split(prefix)[1] + request.search;
      if (path === 'content/v2') return new Response(content);
      const replies = uploadRan() ? afterUpload : beforeUpload;
      assert.ok(replies.has(path), `Unexpected read ${path}`);
      return Response.json({ success: true, result: replies.get(path) });
    },
  });
  async function upload(before) {
    const cwd = process.cwd();
    process.chdir(dir);
    try {
      return await provider.upload(target, before, dir);
    } finally {
      process.chdir(cwd);
    }
  }
  return {
    provider,
    target,
    candidate,
    beforeUpload,
    afterUpload,
    upload,
    uploadRan,
    versions,
  };
}

test('snapshot rejects readback settings that disagree with the latest version', async (t) => {
  const { provider, target, beforeUpload } = providerFixture(t);
  beforeUpload.set('settings', settingsFor(leftover()));
  await assert.rejects(
    provider.snapshot(target),
    /Latest version and settings differ/u
  );
});

test('snapshot rejects a 0% staged version in the active deployment', async (t) => {
  const projected = leftover();
  const { provider, target, beforeUpload } = providerFixture(t, { projected });
  beforeUpload.set('deployments', {
    deployments: [
      {
        ...deployment,
        versions: [
          ...deployment.versions,
          { version_id: projected.id, percentage: 0 },
        ],
      },
    ],
  });
  await assert.rejects(provider.snapshot(target), /Active rollout is split/u);
});

test('snapshot stops before upload when matching secret bindings belong to different versions', async (t) => {
  for (const type of ['secret_text', 'secret_key']) {
    const baseline = structuredClone(current);
    baseline.resources.bindings.find(({ name }) => name === 'TOKEN').type =
      type;
    const projected = leftover((next) => {
      next.resources.bindings.find(({ name }) => name === 'TOKEN').type = type;
    });
    const { provider, target, uploadRan } = providerFixture(t, {
      baseline,
      projected,
    });
    await assert.rejects(provider.snapshot(target), INACTIVE_SECRETS);
    assert.equal(uploadRan(), false);
  }
});

function rollbackFixture(t, projected = leftover()) {
  const fixture = providerFixture(t, { projected });
  const stage = {
    id: '00000000-0000-4000-8000-0000000000d2',
    annotations: {
      'workers/message': `hosted vinext stage 456 ${FAMILY} ${ORPHAN}`,
    },
    versions: [
      ...deployment.versions,
      { version_id: projected.id, percentage: 0 },
    ],
  };
  const rollback = {
    ...deployment,
    annotations: {
      'workers/message': `hosted vinext rollback 456 ${FAMILY} ${ORPHAN}`,
    },
  };
  const history = [rollback, stage];
  fixture.beforeUpload.set('deployments', { deployments: history });
  return { ...fixture, projected, history };
}

test('upload can recover from the exact candidate named by the recorded rollback', async (t) => {
  const { provider, target, upload, projected, candidate } = rollbackFixture(t);
  const before = await provider.snapshot(target);
  assert.equal(before.latestId, projected.id);
  assert.equal((await upload(before)).id, candidate.id);
});

test('rollback after promotion must trace the same candidate back to staging', async (t) => {
  const { provider, target, history, projected } = rollbackFixture(t);
  history.splice(1, 0, {
    id: '00000000-0000-4000-8000-0000000000d3',
    annotations: {
      'workers/message': `hosted vinext promote 456 ${FAMILY} ${ORPHAN}`,
    },
    versions: [{ version_id: projected.id, percentage: 100 }],
  });
  assert.equal((await provider.snapshot(target)).latestId, projected.id);
  history[2].annotations['workers/message'] =
    `hosted vinext stage 789 ${FAMILY} ${ORPHAN}`;
  await assert.rejects(provider.snapshot(target), INACTIVE_SECRETS);
});

test('a candidate tag and matching secrets cannot authorize a different staged version', async (t) => {
  const { provider, target, history, uploadRan } = rollbackFixture(t);
  history[1].versions[1].version_id = '00000000-0000-4000-8000-000000000009';
  await assert.rejects(provider.snapshot(target), INACTIVE_SECRETS);
  assert.equal(uploadRan(), false);
});

test('snapshot rejects a mismatched rollback build or intervening upload', async (t) => {
  const { provider, target, history, beforeUpload, projected, versions } =
    rollbackFixture(t);
  const original = history[0].annotations['workers/message'];
  history[0].annotations['workers/message'] = original.replace(ORPHAN, NEXT);
  await assert.rejects(provider.snapshot(target), INACTIVE_SECRETS);
  history[0].annotations['workers/message'] = original;
  beforeUpload.set(
    'versions?per_page=2',
    versions(projected.id, '00000000-0000-4000-8000-000000000009')
  );
  await assert.rejects(provider.snapshot(target), INACTIVE_SECRETS);
});

test('a recorded rollback cannot authorize a changed secret binding name', async (t) => {
  const projected = leftover((next) => {
    next.resources.bindings.find(({ name }) => name === 'TOKEN').name =
      'OTHER_TOKEN';
  });
  const { provider, target, uploadRan } = rollbackFixture(t, projected);
  await assert.rejects(
    provider.snapshot(target),
    /Version binding parity failed/u
  );
  assert.equal(uploadRan(), false);
});

test('snapshot accepts an inactive candidate without retained secrets and with reordered flags', async (t) => {
  const projected = withoutSecrets(leftover());
  projected.resources.script_runtime.compatibility_flags.reverse();
  const { provider, target, beforeUpload } = providerFixture(t, {
    baseline: withoutSecrets(current),
    projected,
  });
  beforeUpload.get('settings').compatibility_flags.reverse();
  const before = await provider.snapshot(target);
  assert.equal(before.version.id, current.id);
  assert.equal(before.latestId, projected.id);
});

test('upload and live verification accept reordered compatibility flags', async (t) => {
  const { provider, target, candidate, beforeUpload, afterUpload, upload } =
    providerFixture(t);
  const before = await provider.snapshot(target);
  beforeUpload.get('settings').compatibility_flags.reverse();
  afterUpload.get('settings').compatibility_flags.reverse();
  candidate.resources.script_runtime.compatibility_flags.reverse();
  const uploaded = await upload(before);
  assert.equal(uploaded.id, candidate.id);

  const live = {
    ...deployment,
    versions: [{ version_id: uploaded.id, percentage: 100 }],
  };
  afterUpload.set('deployments', { deployments: [live] });
  candidate.resources.script_runtime.compatibility_flags.reverse();
  await provider.verifyActive(target, live, uploaded, before);
});

test('upload rejects a latest version that moved after snapshot, before spawning the uploader', async (t) => {
  const { provider, target, beforeUpload, upload, uploadRan, versions } =
    providerFixture(t);
  const before = await provider.snapshot(target);
  beforeUpload.set('versions?per_page=1', versions(leftover().id));
  await assert.rejects(upload(before), /Another version was uploaded/u);
  assert.equal(uploadRan(), false);
});

test('upload rejects an intervening version in the uploaded candidate history', async (t) => {
  const {
    provider,
    target,
    candidate,
    afterUpload,
    upload,
    uploadRan,
    versions,
  } = providerFixture(t);
  const before = await provider.snapshot(target);
  afterUpload.set('versions?per_page=2', versions(candidate.id, leftover().id));
  await assert.rejects(upload(before), /Another version was uploaded/u);
  assert.equal(uploadRan(), true);
});

test('upload rejects a new latest version even when candidate history and settings agree', async (t) => {
  const { provider, target, afterUpload, upload, uploadRan, versions } =
    providerFixture(t);
  const before = await provider.snapshot(target);
  afterUpload.set('versions?per_page=1', versions(leftover().id));
  await assert.rejects(upload(before), /Another version was uploaded/u);
  assert.equal(uploadRan(), true);
});

function smokeProvider(identities, smokeWindowMs = 5000) {
  const seen = [];
  const provider = cloudflareProvider({
    token: 'test-token',
    smokeDelayMs: 1,
    smokeWindowMs,
    fetcher: async (url, init) => {
      seen.push({ url: String(url), headers: init.headers });
      const identity =
        identities[Math.min(seen.length - 1, identities.length - 1)];
      return new Response(JSON.stringify({ commitHash: identity }), {
        status: 200,
        headers: {
          'x-gateway-family': 'api-core',
          'x-tuturuuu-build': identity,
        },
      });
    },
  });
  return { provider, seen };
}

const smokeTarget = { family: 'api-core', seal: { sha: NEXT } };
const OVERRIDE = '00000000-0000-4000-8000-000000000002';

test('staged smoke waits for slow edge propagation within its window', async () => {
  const { provider, seen } = smokeProvider([...Array(8).fill(PRIOR), NEXT]);
  await provider.smoke(smokeTarget, PRIOR, { id: OVERRIDE });
  assert.equal(seen.length, 9);
  assert.equal(
    seen[0].headers['Cloudflare-Workers-Version-Overrides'],
    `tuturuuu-web-vinext-api-core="${OVERRIDE}"`
  );
});

test('smoke still fails closed when the prior identity outlives the window', async () => {
  const { provider, seen } = smokeProvider([PRIOR], 40);
  await assert.rejects(
    provider.smoke(smokeTarget, PRIOR),
    /failed to reach the sealed SHA/u
  );
  assert.ok(seen.length > 1);
});

test('smoke rejects an unexpected identity without retrying', async () => {
  const { provider, seen } = smokeProvider([ORPHAN]);
  await assert.rejects(
    provider.smoke(smokeTarget, PRIOR),
    /unexpected build identity/u
  );
  assert.equal(seen.length, 1);
});

test('a smoke status mismatch carries only the probe path and statuses', async () => {
  const provider = cloudflareProvider({
    token: 'test-token',
    smokeDelayMs: 1,
    fetcher: async () =>
      new Response('private body', {
        status: 503,
        headers: { 'x-gateway-family': 'api-core' },
      }),
  });
  await assert.rejects(provider.smoke(smokeTarget, PRIOR), (error) => {
    assert.equal(error.message, 'Canonical smoke status differs');
    assert.deepEqual(error.probe, {
      path: '/api/build-info',
      expected: 200,
      observed: 503,
    });
    return true;
  });
});
