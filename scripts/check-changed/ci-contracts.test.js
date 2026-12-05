const { LEGACY_CONFIG_PREFIX } = require('../ci/worker-config-path.cjs');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { configFiles } = require('../check-meet-ai-containment.js');
const { planChecks } = require('./plan.js');

const root = path.resolve(__dirname, '../..');
const catalogFile = 'config/feature-flag-catalog.json';
const catalogSource = 'apps/example/src/flag.ts';

function plan(file, status = 'M', overrides = {}) {
  return planChecks([{ file, status }], {
    root,
    workspaces: [],
    base: 'abc123',
    branch: 'fix/ci-gates',
    oxfmtBinary: 'oxfmt',
    exists: (candidate) => fs.existsSync(path.join(root, candidate)),
    hasVitest: (workspace) => workspace === 'packages/feature-flags',
    readMeetDurableRoomTests: () => [],
    readSource: (candidate) =>
      candidate === catalogFile
        ? JSON.stringify({ flags: [{ sources: [catalogSource] }] })
        : fs.readFileSync(path.join(root, candidate), 'utf8'),
    ...overrides,
  }).steps;
}

const contractCases = [
  [
    'scripts/ci/production-worker-origins.test.mjs',
    [
      'apps/roadmap/void.config.ts',
      `apps/gateway/${LEGACY_CONFIG_PREFIX}.jsonc`,
      `packages/example/${LEGACY_CONFIG_PREFIX}.production.toml`,
      'apps/gateway/cloudflare.config.ts',
      'scripts/ci/production-worker-origins.mjs',
    ],
    ['apps/gateway/src/worker.ts'],
  ],
  [
    'scripts/ci/production-publication-coverage.test.mjs',
    [
      'tuturuuu.ci.ts',
      'tuturuuu.ts',
      'scripts/ci/production-publication-coverage.ts',
      'scripts/ci/production-publication-policy.ts',
      'scripts/ci/serving-workers-apps.mjs',
      'scripts/ci/wave1-native-profiles.json',
      '.github/workflows/vercel-production.yaml',
      '.github/workflows/serving-workers-production.yaml',
      '.github/workflows/wave1-native-production.yaml',
      '.github/workflows/calendar-cloudflare.yaml',
    ],
    ['.github/workflows/type-check.yaml', 'packages/utils/src/seo-policy.json'],
  ],
  [
    'scripts/ci/production-serving-topology.test.mjs',
    [
      'tuturuuu.ci.ts',
      'scripts/ci/production-serving-topology.ts',
      'scripts/ci/wave1-native-profiles.json',
    ],
  ],
  [
    'scripts/generate-app-seo.test.js',
    [
      'packages/utils/src/seo-policy.json',
      'scripts/app-directories.json',
      'scripts/safe-fs.js',
      'apps/nova/public/sitemap.xml',
      'apps/colab/index.html',
    ],
    ['packages/utils/package.json', 'apps/web/src/app/page.tsx'],
  ],
  [
    'scripts/ci/affected-apps.test.mjs',
    [
      'scripts/ci/affected-apps.mjs',
      'scripts/ci/affected-apps-imports.mjs',
      'scripts/ci/affected-apps.extra-edges.json',
      'apps/web/package.json',
      'packages/ui/src/example.tsx',
    ],
    ['apps/calendar/README.md', 'scripts/ci/unrelated.json'],
  ],
  [
    'scripts/ci/affected-gate-workflows.test.js',
    [
      'scripts/ci/affected-gate.mjs',
      'scripts/ci/ci-plan-catalog.json',
      '.github/actions/affected-gate/action.yml',
    ],
  ],
  [
    'scripts/ci/ci-plan.test.mjs',
    ['scripts/ci/ci-plan-catalog.json', 'tuturuuu.ci.ts'],
  ],
  [
    'scripts/ci/pr-blast-radius.test.mjs',
    [
      '.github/workflows/new-workflow.yaml',
      '.github/workflows/codeql.yml',
      'scripts/ci/pr-blast-radius.mjs',
      'scripts/ci/affected-gate.mjs',
      'scripts/ci/ci-plan-catalog.json',
    ],
    ['.github/actions/setup-bun/action.yml', '.github/workflows/README.md'],
  ],
  [
    'scripts/ci/web-e2e-dependency-context.test.js',
    [
      'package.json',
      'apps/web/package.json',
      'packages/utils/package.json',
      ...['web', 'hive', 'hive-realtime', 'meet-realtime', 'supermemory'].map(
        (app) => `apps/${app}/Dockerfile`
      ),
      'scripts/check-docker-web.js',
      'scripts/docker-web/prod-compose-include.js',
      'scripts/paused-runtimes.js',
    ],
    ['apps/roadmap/Dockerfile', 'packages/utils/src/index.ts'],
  ],
  [
    'scripts/docs-audit.test.js',
    ['scripts/docs-audit.js', 'scripts/ci/check-agent-budget.js'],
  ],
  [
    'scripts/paused-runtimes.test.js',
    [
      'package.json',
      'release-please-config.json',
      'scripts/run-script-tests.js',
      'scripts/check.js',
    ],
  ],
  [
    'scripts/ci/paused-migration-workflows.test.js',
    [
      'package.json',
      '.oxfmtrc.json',
      'scripts/ci/test-shards.js',
      '.github/workflows/type-check.yaml',
      '.github/workflows/docker-setup-check.yaml',
    ],
  ],
  [
    'scripts/check-mobile-api-mappings.test.js',
    [
      'scripts/cli-api-route-ownership.json',
      'packages/sdk/src/cli/ieeai-edufest.ts',
      '.github/workflows/mobile-api-mappings.yaml',
    ],
  ],
  [
    'scripts/has-workspace-permission-caller-scope.test.js',
    [
      'apps/database/supabase/migrations/20261129090000_example.sql',
      '.github/workflows/workspace-permission-scope-contract.yaml',
    ],
  ],
  [
    'scripts/check-meet-ai-containment.test.js',
    [...configFiles(), '.github/workflows/meet-cloudflare.yaml'],
  ],
  [
    'scripts/ci/check-workflow-config.test.js',
    ['tuturuuu.ts', 'tuturuuu.ci.ts', 'scripts/ci/workflow-config-core.ts'],
  ],
  [
    'scripts/ci/type-check-inline-workflow.test.js',
    ['.github/workflows/type-check.yaml', '.github/workflows/ci-check.yml'],
  ],
  [
    'scripts/ci/security-gitleaks-suppression.test.js',
    [
      '.github/workflows/security-checks.yaml',
      '.github/security/gitleaks.toml',
    ],
  ],
  [
    'scripts/ci/web-e2e-input-cache.test.js',
    ['.github/workflows/e2e-smoke-report-only.yaml'],
  ],
  [
    'apps/database/scripts/public-schema-catalog.test.mjs',
    [
      'apps/database/scripts/public-schema-catalog.mjs',
      '.github/workflows/public-schema-guard.yaml',
    ],
  ],
  ...['api', 'gateway', 'status-api'].map((app) => [
    `scripts/ci/${app}-cloudflare-workflow.test.js`,
    [`.github/workflows/${app}-cloudflare.yaml`],
  ]),
  [
    'scripts/ci/worlds-cloudflare-workflow.test.js',
    [
      '.github/workflows/worlds-cloudflare.yaml',
      '.github/workflows/deploy-coordinator-cloudflare.yaml',
      'scripts/ci/fixtures/cf-worker-parity/worlds.json',
    ],
  ],
  [
    'scripts/ci/turbo-cache-workflow.test.js',
    ['.github/workflows/turbo-cache-cloudflare.yaml', 'tuturuuu.ci.ts'],
  ],
  [
    'scripts/check-visible-loading-text.test.js',
    [
      'apps/meet/src/runtime/page-view.tsx',
      'packages/ui/src/components/ui/button.tsx',
      'scripts/visible-loading-text-baseline.json',
      'scripts/check-visible-loading-text.js',
    ],
    [
      'apps/docs/platform/features/meet-calls.mdx',
      'apps/mobile/lib/main.dart',
      'scripts/fixtures/meet-transcript-readers.json',
      'apps/meet/src/runtime/page-loader.ts',
      'packages/ui/src/hooks/use-toast.ts',
      'apps/web/src/components/history.test.tsx',
      'packages/ui/src/components/button.stories.tsx',
      'packages/ui/src/__tests__/button.tsx',
      'apps/docs/snippets/loading.jsx',
      'apps/mobile/web/loading.tsx',
    ],
  ],
  [
    'scripts/meet-erase-inventory.test.mjs',
    [
      'apps/web/src/app/api/v1/workspaces/route.ts',
      'packages/ai/src/meetings/usage.ts',
      'apps/database/supabase/migrations/20261205000000_example.sql',
      'apps/database/supabase/migrations/archive/20261205000000_example.sql',
      'apps/web/docker/log-drain-init.sql',
      'packages/db/sql/example.sql',
      'scripts/fixtures/meet-erase-inventory.json',
      'scripts/tracked-source-files.mjs',
      'scripts/tracked-source-files.fixture.mjs',
      'scripts/meet-inventory-scopes.js',
      'packages/utils/package.json',
      'packages/types/src/supabase.ts',
    ],
    [
      'apps/meet/src/runtime/page-loader.ts',
      'apps/database/supabase/seed.sql',
      'apps/docs/platform/features/meet-calls.mdx',
      'apps/web/src/lib/history.test.ts',
      'packages/ui/src/__tests__/history.ts',
      'packages/ai/src/meetings/__fixtures__/usage.ts',
      'apps/web/src/types/history.d.ts',
      'packages/ui/dist/index.js',
      'apps/web/.next/server/page.js',
      'packages/ai/package.json',
    ],
  ],
  [
    'scripts/meet-transcript-readers.test.mjs',
    [
      'apps/meet-realtime/src/room-service.ts',
      'packages/meet-core/src/features/call/server/transcript.ts',
      'apps/database/supabase/migrations/20261205000000_example.sql',
      'scripts/ci/meet-build-metadata.js',
      'scripts/fixtures/meet-transcript-readers.json',
      'scripts/meet-inventory-scopes.js',
      'scripts/tracked-source-files.fixture.mjs',
    ],
    [
      'apps/docs/platform/features/meet-calls.mdx',
      '.github/workflows/meet-cloudflare.yaml',
      'apps/mobile/lib/main.dart',
      'apps/meet/src/reader.test.ts',
      'packages/types/src/supabase.ts',
      'apps/database/supabase/tests/transcript.sql',
      'scripts/tmp/transcript-export.mjs',
      'apps/meet/dist/reader.js',
      'packages/ui/src/__fixtures__/transcript.ts',
    ],
  ],
  [
    'scripts/proxy-matcher-guard.test.js',
    [
      'apps/tasks/src/proxy.ts',
      'apps/tasks/public/apple-touch-icon.png',
      'apps/web/public/media/logos/light.svg',
      'apps/tasks/public/.png',
      'scripts/proxy-guard-scopes.js',
    ],
    [
      'apps/tasks/src/proxy.test.ts',
      'apps/tasks/public/robots.txt',
      'apps/tasks/src/public/logo.png',
      'packages/auth/src/proxy.ts',
    ],
  ],
  [
    'scripts/proxy-guard-parity.test.js',
    [
      'apps/tasks/src/proxy.ts',
      'apps/tasks/package.json',
      'apps/shortener/vitest.config.ts',
      'apps/shortener/src/native/worker-api-guard.test.ts',
      'apps/playground/void.config.ts',
      'apps/playground/cloudflare/public-worker.ts',
      'apps/playground/cloudflare/public-boundary.test.mjs',
      'apps/shortener/src/app/page.tsx',
      'apps/shortener/src/app',
      'scripts/proxy-guard-scopes.js',
    ],
    [
      'apps/tasks/src/proxy.test.ts',
      'apps/tasks/src/application/page.tsx',
      'apps/tasks/cloudflare/public-worker.ts',
      'packages/utils/src/api-proxy-guard.ts',
    ],
  ],
  [
    'scripts/satellite-locale-negotiation.test.mjs',
    ['apps/finance/src/proxy.ts', 'scripts/proxy-guard-scopes.js'],
    [
      'apps/finance/package.json',
      'apps/finance/src/proxy.test.ts',
      'apps/finance/src/lib/proxy.ts',
    ],
  ],
  [
    'scripts/ci/proxy-load-coverage.test.js',
    [
      'apps/tasks/src/proxy.ts',
      'apps/tasks/package.json',
      'apps/tasks/src/proxy.test.ts',
      'apps/tasks/src/app/page.test.tsx',
      'apps/tasks/src/.test.ts',
      'apps/tasks/src/.test.tsx',
      'scripts/proxy-guard-scopes.js',
    ],
    [
      'apps/tasks/src/node_modules/pkg/index.test.ts',
      'apps/tasks/src/proxy-utils.ts',
      'apps/tasks/e2e/proxy.test.ts',
      'packages/auth/src/proxy.test.ts',
    ],
  ],
  [
    'scripts/tracked-source-files.test.mjs',
    ['scripts/tracked-source-files.fixture.mjs'],
    [
      'scripts/fixtures/meet-erase-inventory.json',
      'scripts/meet-inventory-scopes.js',
    ],
  ],
  [
    'scripts/check-changed/ci-contracts.test.js',
    [
      'scripts/meet-inventory-scopes.js',
      'scripts/check-visible-loading-text.js',
      'scripts/proxy-guard-scopes.js',
    ],
    [
      'scripts/tracked-source-files.fixture.mjs',
      'scripts/fixtures/meet-transcript-readers.json',
      'scripts/visible-loading-text-baseline.json',
    ],
  ],
];

function plannedNodeTests(file, status) {
  const step = plan(file, status).find(({ id }) => id === 'script-tests');
  return step?.args.slice(2) ?? [];
}

for (const [suite, triggers, unrelated = []] of contractCases) {
  test(`${suite} runs once for each input and skips unrelated paths`, () => {
    for (const file of [...triggers, suite]) {
      assert.deepEqual(
        plannedNodeTests(file).filter((testFile) => testFile === suite),
        [suite],
        file
      );
    }
    for (const file of [...unrelated, 'README.md']) {
      assert.ok(!plannedNodeTests(file).includes(suite), file);
    }
  });
}

test('adding or removing an App Router tree reruns the proxy guard parity check', () => {
  // Parity classifies an app as Next or native Start by whether src/app exists,
  // so the first file added there or the last one removed changes its verdict.
  for (const status of ['A', 'D'])
    for (const file of [
      'apps/shortener/src/app/page.tsx',
      'apps/tasks/src/app/[locale]/layout.tsx',
      'apps/new-next-app/package.json',
    ])
      assert.ok(
        plannedNodeTests(file, status).includes(
          'scripts/proxy-guard-parity.test.js'
        ),
        `${status} ${file}`
      );
});

test('new app manifests select SEO, graph and E2E dependency contexts', () => {
  const selected = plannedNodeTests('apps/new-next-app/package.json', 'A');
  assert.ok(selected.includes('scripts/generate-app-seo.test.js'));
  assert.ok(selected.includes('scripts/ci/affected-apps.test.mjs'));
  assert.ok(selected.includes('scripts/ci/web-e2e-dependency-context.test.js'));
  assert.ok(
    plannedNodeTests('apps/new-supplier/README.md', 'A').includes(
      'scripts/ci/affected-apps.test.mjs'
    )
  );
  assert.ok(
    plannedNodeTests('packages/removed/package.json', 'D').includes(
      'scripts/ci/web-e2e-dependency-context.test.js'
    )
  );
});

const guardCases = [
  [
    'mobile-api-mappings',
    [
      'apps/mobile/lib/core/config/api_config.dart',
      'apps/mobile/lib/data/sources/api_client.dart',
      'apps/tasks/src/app/api/example/route.ts',
      'apps/web/src/legacy-api-routes/route.ts',
      'apps/calendar/src/proxy.ts',
      'apps/tanstack-web/migration/route-manifest.json',
      'packages/sdk/src/cli/ieeai-edufest.ts',
      'scripts/app-directories.json',
      'scripts/cli-api-route-ownership.json',
      'scripts/check-mobile-api-mappings.js',
      '.github/workflows/mobile-api-mappings.yaml',
    ],
    ['apps/site/src/app/page.tsx', 'packages/sdk/src/cli/ieeai.test.ts'],
  ],
  [
    'vitest:feature-flag-catalog',
    [
      catalogFile,
      'config/feature-flags.json',
      'packages/feature-flags/src/catalog.test.ts',
      'packages/feature-flags/src/lifecycle.mjs',
      'packages/feature-flags/src/runtime-policy.ts',
      'packages/feature-flags/src/registry.generated.ts',
      'packages/feature-flags/package.json',
      'packages/feature-flags/vitest.config.ts',
      'packages/utils/src/feature-flags/data.ts',
      'apps/admin/src/app/[locale]/(dashboard)/[wsId]/secrets/constants.ts',
      'apps/admin/src/lib/topic-announcements.ts',
      'apps/admin/src/lib/mobile-deployment/constants.ts',
      'apps/mobile/lib/core/config/env.dart',
      catalogSource,
    ],
    [
      'apps/example/src/unrelated.ts',
      'config/feature-flag-catalog.example.json',
    ],
  ],
  [
    'contacts-route-manifest',
    [
      'apps/contacts/src/app/example/page.tsx',
      'apps/contacts/public/a.svg',
      'apps/contacts/start-route-manifest.json',
      'apps/contacts/cloudflare/generate-inventory.ts',
      'packages/utils/package.json',
      '.github/workflows/contacts-start-candidate.yaml',
      '.oxfmtrc.json',
    ],
    ['apps/tasks/src/app/example/page.tsx', 'apps/contacts/README.md'],
  ],
  [
    'mobile-assistant-compat-fold',
    [
      'apps/mobile/tool/generate_assistant_compat_fold.mjs',
      'apps/mobile/lib/features/assistant/bridge/assistant_secret_normalize.dart',
      'apps/mobile/lib/features/assistant/bridge/assistant_secret_compat_fold.g.dart',
      '.github/workflows/mobile.yaml',
    ],
    ['apps/mobile/lib/main.dart'],
  ],
  [
    'meet-ai-containment',
    [
      ...configFiles(),
      'apps/meet-realtime/void.worker.config.ts',
      'scripts/check-meet-ai-containment.js',
      '.github/workflows/meet-cloudflare.yaml',
    ],
    ['apps/meet/src/app/page.tsx', 'apps/chat/void.config.ts'],
  ],
  [
    'codex-plugin',
    [
      'plugins/tuturuuu/scripts/validate_plugin.py',
      '.github/workflows/codex-plugin.yaml',
      '.agents/plugins/marketplace.json',
      '.claude-plugin/marketplace.json',
      'skills.sh.json',
      'apps/docs/docs.json',
      'apps/docs/build/development-tools/git-conventions.mdx',
      'tuturuuu.ci.ts',
    ],
    [],
  ],
  [
    'docs-audit',
    [
      'docs-internal/build/devops/example.mdx',
      'plugins/tuturuuu/skills/example/SKILL.md',
      'scripts/docs-audit.js',
      'scripts/ci/check-agent-budget.js',
      '.github/workflows/docs-seo-check.yaml',
    ],
  ],
  [
    'migration-timestamps',
    [
      'scripts/check-migration-timestamps.js',
      '.github/workflows/check-migration-timestamps.yml',
    ],
  ],
  [
    'i18n-translation-check',
    [
      'apps/web/messages/vi.json',
      'package.json',
      'scripts/run-i18n-check.js',
      '.github/workflows/i18n-check.yaml',
    ],
  ],
  ['api-route-wrappers', ['scripts/generate-web-api-route-wrappers.js']],
  [
    'mounted-client-api',
    ['scripts/check-mounted-client-api.js', 'scripts/auth-guards.js'],
  ],
  [
    'csv-export-safety',
    [
      'scripts/check-csv-export-safety.js',
      'scripts/check-csv-export-safety/scan.js',
      'scripts/auth-guards.js',
    ],
  ],
  [
    'route-segment-config',
    ['scripts/check-route-segment-config.js', 'scripts/auth-guards.js'],
  ],
  [
    'native-dialogs',
    [
      'scripts/check-native-dialogs.js',
      'scripts/check-native-dialogs/baseline.json',
      'scripts/check-changed/committed-tree.js',
      'scripts/ci/mail-node-scopes.mjs',
      'scripts/auth-guards.js',
    ],
    ['apps/web/src/x.test.ts', 'apps/web/src/x.server-mock.ts'],
  ],
  [
    'ui-emoji',
    [
      'scripts/check-ui-emoji.js',
      'scripts/check-ui-emoji-baseline.json',
      'scripts/check-ui-emoji/extract.js',
      'scripts/check-ui-emoji/scope.js',
      'apps/external/src/app/sdk/hooks/use-file-handlers.ts',
      'apps/web/src/example.tsx',
    ],
  ],
  [
    'satellite-api-catchall',
    [
      'scripts/check-satellite-api-catchall.js',
      'scripts/check-satellite-api-catchall/exceptions.json',
      'scripts/check-satellite-api-catchall/next-config.js',
      'apps/web/src/app/api/v1/integrations/discord/route.ts',
      'scripts/auth-guards.js',
    ],
  ],
];

for (const [id, triggers, unrelated = []] of guardCases) {
  test(`${id} follows its inputs, including deletions`, () => {
    for (const file of triggers) {
      for (const status of ['M', 'D']) {
        assert.ok(
          plan(file, status).some((step) => step.id === id),
          file
        );
      }
    }
    for (const file of [...unrelated, 'README.md']) {
      assert.ok(!plan(file).some((step) => step.id === id), file);
    }
  });
}

test('a manifest-only UI scope change schedules the emoji guard', () => {
  const steps = plan('packages/transactional/package.json');
  assert.ok(steps.some(({ id }) => id === 'ui-emoji'));
});

test('a locale-only change schedules the UI emoji guard', () => {
  const steps = plan('apps/web/messages/vi.json');
  assert.ok(steps.some(({ id }) => id === 'ui-emoji'));
});

test('catalog coverage runs a single named Vitest file', () => {
  const step = plan(catalogFile).find(
    ({ id }) => id === 'vitest:feature-flag-catalog'
  );
  assert.equal(step.command, 'bun');
  assert.equal(step.cwd, 'packages/feature-flags');
  assert.deepEqual(step.args, [
    'x',
    '--no-install',
    'vitest',
    'run',
    '--maxWorkers=2',
    'src/catalog.test.ts',
  ]);
  assert.deepEqual(step.explicitVitestTests, ['src/catalog.test.ts']);
  assert.deepEqual(step.inputPaths, ['config', catalogSource]);
  assert.ok(
    !plan('packages/feature-flags/src/catalog.test.ts').some(
      ({ id }) => id === 'vitest:packages/feature-flags'
    )
  );
  const related = plan('packages/feature-flags/src/catalog.ts').find(
    ({ id }) => id === 'vitest:packages/feature-flags'
  );
  assert.ok(related.args.includes('--exclude'));
  assert.ok(related.args.includes('src/catalog.test.ts'));
});

const publicFetchWorkerInputs = [
  'packages/utils/src/public-fetch/server.ts',
  'packages/utils/src/public-fetch/deadline.ts',
  'packages/utils/src/public-fetch/destination.ts',
  'packages/utils/src/public-fetch/worker-dns.ts',
  'packages/utils/src/public-url-policy.ts',
  'packages/utils/src/read-bounded-response.ts',
  'packages/utils/test/public-fetch-workerd-egress.mjs',
  'packages/utils/vitest.config.ts',
  'apps/web/src/lib/cite/metadata-network.ts',
  'apps/web/src/lib/external-chat/safe-control-request.ts',
];

for (const file of publicFetchWorkerInputs) {
  test(`the public fetch workerd suite follows ${file}`, () => {
    for (const status of ['M', 'D']) {
      const step = plan(file, status).find(
        ({ id }) => id === 'vitest:public-fetch-workerd'
      );
      assert.deepEqual(step?.explicitVitestTests, [
        'test/public-fetch-workerd.test.mjs',
      ]);
    }
  });
}

test('unrelated utility and app files skip the public fetch workerd suite', () => {
  for (const file of [
    'packages/utils/src/public-fetch/server.test.ts',
    'packages/utils/src/retired-app-hosts.ts',
    'apps/web/src/lib/chat/moderation.ts',
  ]) {
    assert.ok(
      !plan(file).some(({ id }) => id === 'vitest:public-fetch-workerd'),
      file
    );
  }
});

test('route config guard selects the changed committed tip', () => {
  const commit = 'a'.repeat(40);
  const clean = 'b'.repeat(40);
  const step = plan('AGENTS.md', 'M', {
    committedRefs: [clean, commit],
    committedChanges: new Map([
      [clean, []],
      [commit, [{ status: 'M', file: 'apps/web/src/app/page.js' }]],
    ]),
  }).find(({ id }) => id === 'route-segment-config');
  assert.deepEqual(step?.args, [
    'scripts/check-route-segment-config.js',
    '--commit',
    commit,
  ]);
  assert.equal(step.readsCommittedTree, true);
  assert.ok(
    step.inputPaths.includes('scripts/check-changed/committed-tree.js')
  );
});

test('native dialogs check the changed commit and declare helper and baseline inputs', () => {
  const commit = 'a'.repeat(40);
  const clean = 'b'.repeat(40);
  const step = plan('AGENTS.md', 'M', {
    committedRefs: [clean, commit],
    committedChanges: new Map([
      [clean, []],
      [commit, [{ status: 'M', file: 'scripts/ci/mail-node-scopes.mjs' }]],
    ]),
  }).find(({ id }) => id === 'native-dialogs');
  assert.deepEqual(step?.args, [
    'scripts/check-native-dialogs.js',
    '--commit',
    commit,
    '--base',
    'abc123',
  ]);
  assert.equal(step.readsCommittedTree, true);
  assert.ok(step.inputPaths.includes('scripts/ci/mail-node-scopes.mjs'));
  assert.ok(
    step.inputPaths.includes('scripts/check-native-dialogs/baseline.json')
  );
});
