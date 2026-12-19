import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import {
  injectMergedBindings,
  mergedBindings,
  prepareGatewayVersionOutput,
  publishGatewayVersionOnly,
  rehearseGatewayCfPublication,
  stageGatewayMountRollback,
  writeMergedDeployConfig,
} from './gateway-cf-publication.mjs';
import { cfPrebuiltArgs, runCfPrebuilt } from './cf-build-output-publisher.mjs';

const fixture = new URL(
  './fixtures/gateway-settings-fixture.json',
  import.meta.url
);
const gatewayRoot = fileURLToPath(
  new URL('../../apps/gateway', import.meta.url)
);

test('version-only cf args match M4 gateway publication contract', () => {
  const args = cfPrebuiltArgs({
    traffic: 'version-only',
    dryRun: false,
    sha: 'a'.repeat(40),
    digest: 'd'.repeat(64),
    workerName: 'tuturuuu-gateway',
  });
  assert.ok(args.includes('versions'));
  assert.ok(args.includes('--prebuilt'));
  assert.equal(args.includes('deploy'), false);
});

const wave4Mounts = [
  ['/drive', 'MOUNT_DRIVE', 'tuturuuu-drive'],
  ['/chat', 'MOUNT_CHAT', 'tuturuuu-chat'],
  ['/cms', 'MOUNT_CMS', 'tuturuuu-cms'],
  ['/forms', 'MOUNT_FORMS', 'tuturuuu-forms'],
  ['/git', 'MOUNT_GIT', 'tuturuuu-git'],
  ['/ai', 'MOUNT_AI', 'tuturuuu-ai'],
  ['/docs', 'MOUNT_DOCS', 'tuturuuu-docs-app'],
  ['/sheets', 'MOUNT_SHEETS', 'tuturuuu-sheets'],
  ['/slides', 'MOUNT_SLIDES', 'tuturuuu-slides'],
  ['/wiki', 'MOUNT_WIKI', 'tuturuuu-wiki'],
  ['/external', 'MOUNT_EXTERNAL', 'tuturuuu-external'],
  ['/track', 'MOUNT_TRACK', 'tuturuuu-track'],
  ['/whiteboards', 'MOUNT_WHITEBOARDS', 'tuturuuu-whiteboards'],
  ['/storefront', 'MOUNT_STOREFRONT', 'tuturuuu-storefront'],
];

test('merged deploy config preserves gateway merge parity', () => {
  const dir = mkdtempSync(join(tmpdir(), 'gateway-cf-'));
  try {
    const out = join(dir, 'wrangler.deploy.json');
    const settingsPath = fileURLToPath(fixture);
    const config = writeMergedDeployConfig(settingsPath, out, {
      GATEWAY_WEB_FAMILIES: '',
      WEB_ORIGIN: 'https://web.example.vercel.app',
      MARKETING_ORIGIN: 'https://marketing.example.workers.dev',
    });
    assert.equal(config.name, 'tuturuuu-gateway');
    const paths = config.vars.GATEWAY_MOUNTED_PATHS.split(',');
    const bindings = mergedBindings(config);
    for (const [base, binding, worker] of wave4Mounts) {
      assert.ok(paths.includes(base), `${base} is missing from the upload`);
      assert.ok(
        paths.includes(`${base}/*`),
        `${base}/* is missing from the upload`
      );
      assert.deepEqual(bindings[binding], { type: 'worker', worker });
    }
    assert.ok(readFileSync(out, 'utf8').includes('tuturuuu-gateway'));
    // Rehearsal and publication admit the same vinext families as `write`.
    const vinext = writeMergedDeployConfig(
      settingsPath,
      join(dir, 'vinext.deploy.json'),
      {
        GATEWAY_WEB_FAMILIES: 'api-core,dashboard',
        WEB_ORIGIN: 'https://web.example.vercel.app',
        MARKETING_ORIGIN: 'https://marketing.example.workers.dev',
      }
    );
    assert.equal(vinext.vars.GATEWAY_WEB_FAMILIES, 'api-core,dashboard');
    assert.deepEqual(
      vinext.services.find(({ binding }) => binding === 'WEB_FAMILY_API_CORE'),
      {
        binding: 'WEB_FAMILY_API_CORE',
        service: 'tuturuuu-web-vinext-api-core',
      }
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('merged deploy config refuses to replace an existing file', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'gateway-cf-exclusive-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const out = join(dir, 'deploy.json');
  const env = {
    GATEWAY_WEB_FAMILIES: '',
    WEB_ORIGIN: 'https://web.example.vercel.app',
    MARKETING_ORIGIN: 'https://marketing.example.workers.dev',
  };
  writeFileSync(out, 'sentinel');
  assert.throws(
    () => writeMergedDeployConfig(fileURLToPath(fixture), out, env),
    {
      code: 'EEXIST',
    }
  );
  assert.equal(readFileSync(out, 'utf8'), 'sentinel');
});

test('publish-version-only requires owner LIVE gate', () => {
  assert.throws(
    () =>
      publishGatewayVersionOnly({
        settingsPath: fileURLToPath(fixture),
        env: {
          GATEWAY_CF_VERSION_UPLOAD_LIVE: 'false',
          CLOUDFLARE_API_TOKEN: 'token',
          CLOUDFLARE_ACCOUNT_ID: 'account',
          RUNNER_TEMP: mkdtempSync(join(tmpdir(), 'gw-live-')),
        },
        cfToken: 'token',
        accountId: 'account',
        sha: 'b'.repeat(40),
        digest: 'c'.repeat(64),
      }),
    /GATEWAY_CF_VERSION_UPLOAD_LIVE|'false' !== 'true'/
  );
});

test('rehearse rejects credentials and requires rehearsal flag', () => {
  assert.throws(
    () =>
      rehearseGatewayCfPublication({
        settingsPath: fileURLToPath(fixture),
        env: {
          GATEWAY_PUBLICATION_REHEARSAL: '1',
          CLOUDFLARE_API_TOKEN: 'secret',
          RUNNER_TEMP: mkdtempSync(join(tmpdir(), 'gw-')),
        },
      }),
    /forbids deploy credentials/
  );
});

function buildOutput(env) {
  const root = mkdtempSync(join(tmpdir(), 'gateway-output-'));
  const dir = join(root, '.cloudflare/output/v1/workers/default');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, '../../config.json'), '{}');
  writeFileSync(
    join(dir, 'worker.config.json'),
    JSON.stringify({
      name: 'tuturuuu-gateway',
      compatibilityDate: '2026-09-28',
      env,
      manifest: { type: 'complete', mainModule: 'index.js', modules: {} },
    })
  );
  return root;
}

function mergedConfigDirs(root) {
  return readdirSync(root).filter((name) =>
    name.startsWith('gateway-cf-config-')
  );
}

function rehearsalOptions(root, exec) {
  return {
    settingsPath: fileURLToPath(fixture),
    appRoot: root,
    env: {
      RUNNER_TEMP: root,
      GATEWAY_PUBLICATION_REHEARSAL: '1',
      GATEWAY_WEB_FAMILIES: '',
      WEB_ORIGIN: 'https://web.example.vercel.app',
      MARKETING_ORIGIN: 'https://marketing.example.workers.dev',
    },
    exec,
  };
}

test('rehearsals use a fresh private merged config and clean it up on success', (t) => {
  const root = buildOutput({});
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const paths = [];
  const umask = process.umask(0o022);
  try {
    for (let count = 0; count < 2; count += 1) {
      const result = rehearseGatewayCfPublication(
        rehearsalOptions(root, () => {
          const dirs = mergedConfigDirs(root);
          assert.equal(dirs.length, 1);
          assert.match(dirs[0], /^gateway-cf-config-[A-Za-z0-9]{6}$/u);
          const dir = join(root, dirs[0]);
          const files = readdirSync(dir);
          assert.equal(files.length, 1);
          const path = join(dir, files[0]);
          assert.equal(statSync(dir).mode & 0o777, 0o700);
          assert.equal(statSync(path).mode & 0o777, 0o600);
          paths.push(path);
        })
      );
      assert.equal(result.mergedConfigPath, paths.at(-1));
      assert.deepEqual(mergedConfigDirs(root), []);
    }
  } finally {
    process.umask(umask);
  }
  assert.notEqual(paths[0], paths[1], 'rehearsals must use different paths');
});

test('rehearsal removes the merged config when the upload throws', (t) => {
  const root = buildOutput({});
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const failure = new Error('cf rehearsal failed');
  assert.throws(
    () =>
      rehearseGatewayCfPublication(
        rehearsalOptions(root, () => {
          const dirs = mergedConfigDirs(root);
          assert.equal(dirs.length, 1);
          assert.equal(readdirSync(join(root, dirs[0])).length, 1);
          throw failure;
        })
      ),
    (error) => error === failure
  );
  assert.deepEqual(mergedConfigDirs(root), []);
});

const merged = {
  name: 'tuturuuu-gateway',
  vars: { GATEWAY_MODE: 'active', WEB_ORIGIN: 'https://origin.example' },
  services: [
    { binding: 'MOUNT_LEARN', service: 'tuturuuu-learn' },
    {
      binding: 'WEB_FAMILY_PUBLIC_DOCS',
      service: 'tuturuuu-web-public-docs',
      entrypoint: 'Family',
    },
  ],
};

test('stages only the qualified rollback bindings in a disposable prebuilt copy', () => {
  const root = buildOutput({ GATEWAY_MODE: { type: 'text', value: 'active' } });
  const output = join(root, 'rollback-output');
  const deployJson = JSON.stringify(merged);
  const receipt = {
    digest: 'a'.repeat(64),
    uploadMode: 'cf-prebuilt',
    deployDigest: createHash('sha256').update(deployJson).digest('hex'),
  };
  const workerFile = '.cloudflare/output/v1/workers/default/worker.config.json';
  try {
    writeFileSync(join(root, 'deploy.json'), deployJson);
    writeFileSync(join(root, 'receipt.json'), JSON.stringify(receipt));
    assert.deepEqual(
      stageGatewayMountRollback({ plan: root, output, appRoot: root }),
      receipt
    );
    const readEnv = (path) =>
      JSON.parse(readFileSync(join(path, workerFile), 'utf8')).env;
    assert.deepEqual(readEnv(output), mergedBindings(merged));
    assert.deepEqual(readEnv(root), {
      GATEWAY_MODE: { type: 'text', value: 'active' },
    });
    writeFileSync(join(root, 'deploy.json'), '{}');
    assert.throws(
      () => stageGatewayMountRollback({ plan: root, output, appRoot: root }),
      /digest mismatch/u
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('version publication rejects a different embedded account without logging it', () => {
  const root = buildOutput({});
  try {
    writeFileSync(
      join(root, '.cloudflare/output/v1/config.json'),
      JSON.stringify({ settings: { accountId: 'artifact-account' } })
    );
    assert.throws(
      () =>
        runCfPrebuilt({
          env: {},
          appRoot: root,
          traffic: 'version-only',
          accountId: 'deployment-account',
          exec: () => assert.fail('cf must not start when accounts differ'),
        }),
      (error) => {
        assert.match(
          error.message,
          /differs from the sealed Build Output account/u
        );
        assert.doesNotMatch(
          error.message,
          /artifact-account|deployment-account/u
        );
        return true;
      }
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('the cf upload carries the merged vars and service bindings', () => {
  const root = buildOutput({
    GATEWAY_MODE: { type: 'text', value: 'active' },
  });
  try {
    const worker = injectMergedBindings(root, merged);
    assert.deepEqual(worker.env, {
      GATEWAY_MODE: { type: 'text', value: 'active' },
      WEB_ORIGIN: { type: 'text', value: 'https://origin.example' },
      MOUNT_LEARN: { type: 'worker', worker: 'tuturuuu-learn' },
      WEB_FAMILY_PUBLIC_DOCS: {
        type: 'worker',
        worker: 'tuturuuu-web-public-docs',
        exportName: 'Family',
      },
    });
    assert.equal(worker.compatibilityDate, '2026-09-28');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('injection refuses to drop an emitted binding', () => {
  for (const env of [
    { EXTRA: { type: 'text', value: 'x' } },
    { CACHE: { type: 'kv', id: 'kv' } },
  ]) {
    const root = buildOutput(env);
    try {
      assert.throws(() => injectMergedBindings(root, merged));
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }
  assert.throws(
    () =>
      mergedBindings({
        services: [{ binding: 'X', service: 'y', environment: 'blue' }],
      }),
    /X: env/
  );
});

test('the gated cf upload verifies merged bindings and serving secrets', () => {
  const V2 = '22222222-2222-4222-8222-222222222222';
  const root = buildOutput({
    GATEWAY_MODE: { type: 'text', value: 'active' },
    PUBLIC_WIKI_RATE_LIMIT: {
      type: 'rate-limit',
      namespace: '1921260110',
      simple: { limit: 30, period: 10 },
    },
  });
  const settingsPath = join(root, 'settings.json');
  writeFileSync(
    settingsPath,
    JSON.stringify({
      success: true,
      result: {
        bindings: [
          {
            type: 'plain_text',
            name: 'WEB_ORIGIN',
            text: 'https://web.example',
          },
          {
            type: 'plain_text',
            name: 'MARKETING_ORIGIN',
            text: 'https://marketing.example',
          },
          { type: 'secret_text', name: 'TRUSTED_PROXY_ORIGIN_SECRET' },
        ],
      },
    })
  );
  const emitted = readFileSync(
    join(root, '.cloudflare/output/v1/workers/default/worker.config.json'),
    'utf8'
  );
  const publicationEnv = {
    GATEWAY_CF_VERSION_UPLOAD_LIVE: 'true',
    RUNNER_TEMP: root,
    WEB_ORIGIN: 'https://web.example',
    MARKETING_ORIGIN: 'https://marketing.example',
    GATEWAY_WEB_FAMILIES: '',
  };
  const upload = (bindings) => {
    const staged = prepareGatewayVersionOutput({
      settingsPath,
      appRoot: root,
      env: publicationEnv,
      sha: 'a'.repeat(40),
    });
    assert.deepEqual(mergedConfigDirs(root), []);
    return publishGatewayVersionOnly({
      settingsPath,
      staged,
      env: publicationEnv,
      exec: (_command, args, options) => {
        if (args[2] === 'list') return JSON.stringify([{ id: V2 }]);
        assert.equal(mergedConfigDirs(root).length, 1);
        // The upload sees the injected bindings; record them as text wire.
        uploadedEnv = JSON.parse(
          readFileSync(
            join(
              options.cwd,
              '.cloudflare/output/v1/workers/default/worker.config.json'
            ),
            'utf8'
          )
        ).env;
        return `Worker Version ID: ${V2}\n`;
      },
      sha: 'a'.repeat(40),
      digest: 'a'.repeat(40),
      cfToken: 'token',
      accountId: 'e'.repeat(32),
      readVersion: () => ({
        compatibility_date: '2026-09-28',
        main_module: 'index.js',
        bindings,
      }),
    });
  };
  let uploadedEnv;
  try {
    assert.throws(
      () => upload([]),
      /GATEWAY_MODE: expected plain_text, got missing/
    );
    assert.deepEqual(mergedConfigDirs(root), []);
    // Record the injected bindings as the version readback names them.
    const wire = Object.entries(uploadedEnv).map(([name, binding]) => {
      if (binding.type === 'worker')
        return { type: 'service', name, service: binding.worker };
      if (binding.type === 'rate-limit')
        return {
          type: 'ratelimit',
          name,
          namespace_id: binding.namespace,
          simple: binding.simple,
        };
      return { type: 'plain_text', name, text: binding.value };
    });
    const wrongRate = wire.map((binding) =>
      binding.type === 'ratelimit'
        ? { ...binding, simple: { ...binding.simple, limit: 31 } }
        : binding
    );
    assert.throws(
      () => upload(wrongRate),
      /PUBLIC_WIKI_RATE_LIMIT: rate-limit limit differs/
    );
    assert.throws(
      () => upload(wire),
      /TRUSTED_PROXY_ORIGIN_SECRET: serving secret missing from upload/
    );
    assert.equal(
      upload([
        ...wire,
        { type: 'secret_text', name: 'TRUSTED_PROXY_ORIGIN_SECRET' },
      ]).versionId,
      V2
    );
    assert.deepEqual(mergedConfigDirs(root), []);
    assert.equal(
      readFileSync(
        join(root, '.cloudflare/output/v1/workers/default/worker.config.json'),
        'utf8'
      ),
      emitted
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('stages a version upload preserving an unrelated non-default environment', () => {
  const root = buildOutput({ GATEWAY_MODE: { type: 'text', value: 'active' } });
  const output = join(root, 'rollback-output');
  const workerDir = join(root, '.cloudflare/output/v1/workers/default');
  const workerFile = join(workerDir, 'worker.config.json');
  const worker = JSON.parse(readFileSync(workerFile, 'utf8'));
  worker.manifest = {
    type: 'complete',
    mainModule: 'index.js',
    modules: { 'index.js': { type: 'esm' } },
  };
  writeFileSync(workerFile, JSON.stringify(worker));
  mkdirSync(join(workerDir, 'bundle'), { recursive: true });
  writeFileSync(join(workerDir, 'bundle/index.js'), 'export default {};');
  const config = {
    ...merged,
    services: [{ ...merged.services[1], environment: 'blue' }],
  };
  const deployJson = JSON.stringify(config);
  const receipt = {
    digest: 'a'.repeat(64),
    deployDigest: createHash('sha256').update(deployJson).digest('hex'),
    uploadMode: 'version-config',
  };
  try {
    writeFileSync(join(root, 'deploy.json'), deployJson);
    writeFileSync(join(root, 'receipt.json'), JSON.stringify(receipt));
    stageGatewayMountRollback({ plan: root, output, appRoot: root });
    const upload = JSON.parse(
      readFileSync(join(output, 'version-upload.json'), 'utf8')
    );
    assert.deepEqual(upload.services, config.services);
    assert.ok(upload.no_bundle);
    assert.equal(
      readFileSync(join(output, upload.main), 'utf8'),
      'export default {};'
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
