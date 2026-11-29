import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { LEGACY_CONFIG_PREFIX } from './worker-config-path.cjs';
import {
  productionOriginViolations,
  WORKER_CONFIG_FILE,
} from './production-worker-origins.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
// Exact transitional configs documented in the gateway runbook. A content
// pin prevents a new Worker or binding in the same file inheriting an exception.
const transition = new Map([
  [
    'apps/admin/void.config.ts',
    '94c271e823f707332215e38e69543e5f5a06fe976a0e737976333661b210d3ef',
  ],
  [
    'apps/calendar/void.config.ts',
    'b7c00d7f6e4f7a4c4e3386f1775619d22353262a9a24cc6bd1c1cf1757abeb71',
  ],
  [
    'apps/learn/void.config.ts',
    'd48b76991817103b8c5b907f0400e887e2c3d7d373f5cd0e833461c948471056',
  ],
  [
    'apps/teach/void.config.ts',
    '3d731bff48cf13966ee464eda0571afd6d104c9e292a288b5010d8106bccd524',
  ],
]);

test('production service bindings require both origins off in each config', () => {
  const files = execFileSync(
    'git',
    [
      'ls-files',
      '-z',
      '--cached',
      '--others',
      '--exclude-standard',
      '--',
      `:(glob)**/${LEGACY_CONFIG_PREFIX}*`,
      ':(glob)**/void*.config.ts',
      ':(glob)**/cloudflare.config.ts',
    ],
    {
      cwd: root,
      encoding: 'utf8',
    }
  ).split('\0');
  const seen = new Set();
  const failures = [];
  for (const file of new Set(files)) {
    if (!WORKER_CONFIG_FILE.test(file)) continue;
    let source;
    try {
      source = readFileSync(join(root, file), 'utf8');
    } catch (error) {
      if (error.code === 'ENOENT') continue;
      throw error;
    }
    const violations = productionOriginViolations(file, source).sort();
    if (transition.has(file)) seen.add(file);
    if (!violations.length && !transition.has(file)) continue;
    if (
      violations.length &&
      transition.get(file) === createHash('sha256').update(source).digest('hex')
    )
      continue;
    failures.push({
      file,
      violations: violations.length ? violations : ['remove stale exception'],
    });
  }
  for (const file of transition.keys()) {
    if (!seen.has(file))
      failures.push({ file, violations: ['remove stale exception'] });
  }
  assert.deepEqual(failures, []);
});

test('checks separate environments, TOML and cf service bindings', () => {
  assert.deepEqual(
    productionOriginViolations(
      `${LEGACY_CONFIG_PREFIX}.jsonc`,
      `{
      "workers_dev": false, "preview_urls": false,
      "env": { "staging": {
        "services": [{ "service": "tuturuuu-api" }],
        "workers_dev": true,
      }},
    }`
    ),
    ['workers_dev is true', 'preview_urls is unset']
  );
  assert.deepEqual(
    productionOriginViolations(
      `${LEGACY_CONFIG_PREFIX}.toml`,
      `
      workers_dev = false
      preview_urls = false
      [[services]]
      service = "tuturuuu-api"
    `
    ),
    []
  );
  assert.deepEqual(
    productionOriginViolations(
      'cloudflare.config.ts',
      `
      defineConfig({ worker: {
        workersDev: false, previewUrls: stage,
        env: { API: bindings.service('tuturuuu-api') },
      } });
    `
    ),
    ['preview_urls is Symbol(computed value)']
  );
});

test('rejects opaque overrides in a production-bound worker', () => {
  assert.deepEqual(
    productionOriginViolations(
      'void.config.ts',
      `
      defineConfig({ cloudflare: {
        workers_dev: false, preview_urls: false,
        services: [{ service: 'tuturuuu-api' }],
        ...overrides,
      } });
    `
    ),
    [
      'workers_dev is Symbol(computed value)',
      'preview_urls is Symbol(computed value)',
    ]
  );
});

const serviceBindingEnvs = [
  [
    'logical binding',
    "{ API: enabled && bindings.worker({ worker: 'tuturuuu-api' }) }",
  ],
  [
    'conditional binding',
    "{ API: enabled ? bindings.service('tuturuuu-api') : bindings.secret() }",
  ],
  [
    'conditional spread',
    "{ ...(enabled ? { API: bindings.worker({ worker: 'tuturuuu-api' }) } : {}) }",
  ],
  ['opaque spread reference', '{ ...sharedEnv }'],
  ['opaque spread call', '{ ...getEnv() }'],
  ['opaque env reference', 'sharedEnv'],
  ['opaque env call', 'getEnv()'],
];

for (const [description, env] of serviceBindingEnvs) {
  test(`requires both origins off for ${description}`, () => {
    const config = (enabled) => `
      defineConfig({ worker: {
        workersDev: ${enabled}, previewUrls: ${enabled},
        env: ${env},
      } });
    `;
    assert.deepEqual(
      productionOriginViolations('cloudflare.config.ts', config(true)),
      ['workers_dev is true', 'preview_urls is true']
    );
    assert.deepEqual(
      productionOriginViolations('cloudflare.config.ts', config(false)),
      []
    );
  });
}

test('staging configs with conditional non-service bindings pass', () => {
  for (const app of ['chat-realtime', 'playground-execution']) {
    const file = `apps/${app}/cloudflare.config.ts`;
    assert.deepEqual(
      productionOriginViolations(file, readFileSync(join(root, file), 'utf8')),
      [],
      file
    );
  }
});
