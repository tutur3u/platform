const { WORKER_CONFIG_PATH } = require('../ci/worker-config-path.cjs');
const {
  PUBLIC_ROUTE_ALLOWLIST,
} = require('../ci/security-route-permissions.js');
const {
  isScannedPath: isLoadingTextScannedPath,
} = require('../check-visible-loading-text.js');
const {
  ERASE_INVENTORY,
  TRANSCRIPT_READERS,
} = require('../meet-inventory-scopes.js');
const {
  PROXY_GUARD_PARITY,
  PROXY_LOAD_COVERAGE,
  PROXY_MATCHER_GUARD,
  SATELLITE_LOCALE_NEGOTIATION,
} = require('../proxy-guard-scopes.js');
const APP_MANIFEST = /^apps\/[^/]+\/package\.json$/;
const APP_FILE = /^apps\/[^/]+\//;
const WORKSPACE_MANIFEST = /^(?:apps|packages)\/[^/]+\/package\.json$/;
const WORKSPACE_FILE = /^(?:apps|packages)\/[^/]+\//;
const WORKSPACE_SOURCE = /^(?:apps|packages)\/[^/]+\/.*\.[cm]?[jt]sx?$/;
const WORKFLOW = /^\.github\/workflows\/[^/]+\.ya?ml$/;
const CI_PLANNER =
  /^scripts\/ci\/(?:affected-apps[^/]*|affected-gate|ci-plan|ci-plan-catalog)\.(?:mjs|json)$/;
const CI_CONFIG = /^tuturuuu(?:\.ci)?\.ts$/;
const CATALOG = 'config/feature-flag-catalog.json';
const LOCALE_DATA = /^(?:apps|packages)\/[^/]+\/(.+)\.(?:json|arb)$/;
const INVENTORY_GUARD_SUPPORT =
  /^scripts\/(?:meet-inventory-scopes\.js|tracked-source-files(?:\.fixture)?\.mjs)$/;
const UNIT_SHARD_INPUT =
  /^(?:scripts\/ci\/(?:run-test-shard\.js|test-shards\.js|test-shard-durations\.json)|packages\/meet-core\/(?:ci-test-durations\.json|ci-test-sequencer\.mjs|vitest\.config\.ts))$/;
const UNIT_WORKFLOW =
  /^\.github\/workflows\/(?:turbo-unit-tests|codecov)\.yaml$/;
const E2E_HYGIENE_PAUSED_APPS = new Set(['backend', 'tanstack-web']);
const E2E_HYGIENE_EXTENSION = /\.(?:ts|mts|mjs|js)$/;
const PUBLIC_ROUTE_GUARD_FILES = new Set([
  ...Object.keys(PUBLIC_ROUTE_ALLOWLIST),
  ...Object.values(PUBLIC_ROUTE_ALLOWLIST).flatMap(
    (entry) => entry?.also ?? []
  ),
]);

// Matches the active app E2E files scanned by scripts/e2e/hygiene.mjs.
function isE2EHygieneScannedPath(file) {
  const match = /^apps\/([^/]+)\/(e2e(?:-[^/]*)?)\/(.+)$/.exec(file);
  if (!match || E2E_HYGIENE_PAUSED_APPS.has(match[1])) return false;
  const segments = match[3].split('/');
  if (
    segments.some(
      (segment) => segment === 'node_modules' || segment.startsWith('.')
    )
  ) {
    return false;
  }
  return E2E_HYGIENE_EXTENSION.test(segments.at(-1));
}

// The UI emoji canary lists every JSON or ARB file in an app or package with
// an en or vi folder or file-name part, so any such file can turn it red.
function isLocaleNamedData(file) {
  const match = LOCALE_DATA.exec(file);
  return (
    !!match &&
    match[1].split('/').some((segment) =>
      segment
        .toLowerCase()
        .split(/[._-]/)
        .some((part) => part === 'en' || part === 'vi')
    )
  );
}

// These tests read repository inputs through filesystem scans, JSON
// registries or subprocesses, outside the colocated test discovery path.
const CONTRACT_TESTS = [
  {
    file: 'scripts/ci/runner-efficiency.test.js',
    inputs: [
      /^\.github\/workflows\/(?:i18n-check|i18n-validation|main-fast-checks)\.yaml$/,
    ],
  },
  {
    file: 'scripts/ci/mobile-internal.test.js',
    inputs: [
      /^\.github\/workflows\/mobile-internal\.yaml$/,
      /^apps\/mobile-react-native\/(?:distribution\/|app\.config\.ts$|package\.json$)/,
      /^scripts\/mobile-deployment\/react-native-internal\.mjs$/,
    ],
  },
  {
    file: 'scripts/mobile-deployment/react-native-internal.test.mjs',
    inputs: [
      /^scripts\/mobile-deployment\/(?:react-native-internal|play-beta|verify-store|testflight-groups|build-test-notes)\.mjs$/,
      /^\.github\/workflows\/mobile-internal\.yaml$/,
    ],
  },
  ...[
    'scripts/ci/mobile-rn-internal-workflows.test.js',
    'scripts/mobile-deployment/rn-timer/check.test.mjs',
    'scripts/mobile-deployment/rn-timer/delivery.test.mjs',
    'scripts/mobile-deployment/rn-timer/github.test.mjs',
    'scripts/mobile-deployment/rn-timer/outside.test.js',
    'scripts/mobile-deployment/rn-timer/timer.test.mjs',
  ].map((file) => ({
    file,
    inputs: [
      /^\.github\/(?:actions|mobile-rn-internal-approval)\//,
      /^\.github\/workflows\/(?:ci-check\.yml|mobile-(?:deploy-stores|rn-internal-[a-z]+)\.yaml)$/,
      /^apps\/mobile-react-native\/(?:distribution|plugins|modules)\//,
      /^scripts\/(?:app-version|ci|mobile-deployment)\/[^/]+$/,
      /^scripts\/mobile-deployment\/rn-timer\//,
      /^tuturuuu\.ci\.ts$/,
    ],
  })),
  {
    file: 'scripts/ci/mobile-rn-store-workflow.test.js',
    inputs: [
      /^\.github\/workflows\/mobile-deploy-stores\.yaml$/,
      /^tuturuuu\.ci\.ts$/,
    ],
  },
  {
    file: 'scripts/ci/mobile-rn-store-scripts.test.js',
    inputs: [
      /^apps\/mobile-react-native\/(?:distribution\/|plugins\/|app\.config\.ts$)/,
      /^scripts\/mobile-deployment\/(?:verify-profile\.swift|fetch-apple-bundle\.sh|with-apple-bundle\.mjs)$/,
    ],
  },
  {
    file: 'scripts/ci/mobile-rn-provider-sign-in.test.js',
    inputs: [
      /^apps\/mobile-react-native\/(?:distribution\/|modules\/provider-sign-in\/)/,
      /^apps\/mobile\/(?:README\.md|ios\/Runner\/GoogleService-Info-production\.plist)$/,
    ],
  },
  {
    file: 'scripts/mobile-account-check/account-check.test.mjs',
    inputs: [
      /^\.github\/workflows\/mobile-account-check\.yaml$/,
      /^apps\/mobile-react-native\/(?:distribution\/|package\.json$|src\/(?:config\/env|auth\/turnstile-page)\.ts$)/,
      /^scripts\/mobile-account-check\//,
      /^scripts\/mobile-upgrade\/ui\.mjs$/,
    ],
  },
  {
    file: 'scripts/mobile-request-check/request-check.test.mjs',
    inputs: [
      /^\.github\/workflows\/mobile-request-check\.yaml$/,
      /^apps\/mobile-react-native\/(?:distribution\/|app\.config\.ts$|index\.[^/]+$|src\/data\/request\.ts$)/,
      /^scripts\/mobile-request-check\//,
    ],
  },
  {
    file: 'scripts/mobile-upgrade/ios/simulator.test.mjs',
    inputs: [
      /^\.github\/workflows\/mobile-upgrade-test-ios\.yaml$/,
      /^scripts\/mobile-upgrade\/(?:ios\/|(?:compare|expected|flutter-state)\.mjs$)/,
    ],
  },
  {
    file: 'scripts/mobile-upgrade/mobile-upgrade.test.mjs',
    inputs: [
      /^\.github\/(?:workflows\/mobile-upgrade-test\.yaml|actions\/mobile-upgrade-run\/action\.yml)$/,
      /^apps\/mobile-react-native\/src\/flutter-upgrade\/hive-reader\.ts$/,
      /^scripts\/mobile-upgrade\//,
    ],
  },
  {
    file: 'scripts/mobile-deployment/react-native-store.test.mjs',
    inputs: [
      /^scripts\/mobile-deployment\/(?:react-native-store|react-native-receipt|react-native-internal|play-beta|verify-store|build-test-notes)\.mjs$/,
      /^scripts\/(?:app-version\/(?:allocate|ledger)|ci\/workflow-release-admission)\.mjs$/,
    ],
  },
  {
    file: 'scripts/ci/mobile-test-selection.test.js',
    inputs: [
      /^\.github\/workflows\/mobile\.yaml$/,
      /^scripts\/ci\/mobile-build-selection\.ts$/,
    ],
  },
  {
    file: 'scripts/ci/test-shards.test.js',
    inputs: [
      UNIT_SHARD_INPUT,
      UNIT_WORKFLOW,
      /^\.github\/workflows\/mobile\.yaml$/,
    ],
  },
  {
    file: 'scripts/ci/single-test-execution.test.js',
    inputs: [UNIT_SHARD_INPUT, UNIT_WORKFLOW],
  },
  {
    file: 'scripts/ci/check-completed-validation.test.js',
    inputs: [UNIT_WORKFLOW, /^scripts\/ci\/check-completed-validation\.js$/],
  },
  {
    file: 'scripts/ci/independent-release-ci.test.mjs',
    inputs: [
      UNIT_SHARD_INPUT,
      UNIT_WORKFLOW,
      /^scripts\/ci\/(?:independent-release-ci|queue-test-proof)\.mjs$/,
    ],
  },
  {
    file: 'scripts/ci/production-worker-origins.test.mjs',
    inputs: [
      WORKER_CONFIG_PATH,
      /^scripts\/ci\/worker-config-path\.cjs$/,
      /^scripts\/ci\/(?:production-worker-origins|cf-worker-parity)\.mjs$/,
    ],
  },
  {
    file: 'scripts/ci/production-publication-coverage.test.mjs',
    inputs: [
      CI_CONFIG,
      /^scripts\/ci\/(?:production-publication-(?:coverage|policy)\.ts|serving-workers-apps\.mjs|wave1-native-profiles\.json|(?:mobile-build-selection|production-test-only-paths|mastermind-production-target|tasks-production-inputs|workspace-dependency-closure)\.ts)$/,
      /^\.github\/workflows\/(?:[^/]+-cloudflare|vercel-production|serving-workers-production|wave1-native-production)\.ya?ml$/,
    ],
  },
  {
    file: 'scripts/ci/production-serving-topology.test.mjs',
    inputs: [
      /^tuturuuu\.ci\.ts$/,
      /^scripts\/ci\/(?:production-serving-topology\.ts|wave1-native-profiles\.json)$/,
    ],
  },
  {
    file: 'scripts/ci/production-fleet.test.mjs',
    inputs: [
      /^tuturuuu\.ci\.ts$/,
      /^scripts\/ci\/(?:production-fleet|serving-workers-apps)\.mjs$/,
    ],
    // Adding or removing any file under apps/ can add or remove an app directory.
    changesAppInventory: true,
  },
  {
    file: 'scripts/ci/security-route-guards.test.js',
    inputs: [
      { test: (file) => PUBLIC_ROUTE_GUARD_FILES.has(file) },
      /^scripts\/ci\/security-route-(?:denial|guard-registry|parse|permissions|public-allowlist|refusal-helpers|reviewed-signed-in|shared-reviews|source|verified-guards)\.(?:js|json)$/,
    ],
  },
  {
    file: 'scripts/e2e/hygiene.test.mjs',
    inputs: [
      { test: isE2EHygieneScannedPath },
      /^scripts\/e2e\/(?:hygiene\.mjs|quarantine\.json|sync-baseline\.json)$/,
    ],
  },
  {
    file: 'scripts/generate-app-seo.test.js',
    inputs: [
      APP_MANIFEST,
      /^packages\/utils\/src\/seo-policy\.json$/,
      /^scripts\/(?:app-directories\.json|generate-app-seo\.js|safe-fs\.js)$/,
      /^apps\/[^/]+\/public\/(?:robots\.txt|sitemap\.xml)$/,
      /^apps\/colab\/index\.html$/,
    ],
  },
  {
    file: 'scripts/ci/affected-apps.test.mjs',
    inputs: [
      WORKSPACE_MANIFEST,
      WORKSPACE_SOURCE,
      /^scripts\/ci\/affected-apps[^/]*\.(?:mjs|json)$/,
    ],
    // Tracked non-source paths can introduce or remove package-less workspaces.
    changesWorkspaceInventory: true,
  },
  {
    file: 'scripts/ci/affected-gate-workflows.test.js',
    inputs: [APP_MANIFEST, CI_PLANNER, /^\.github\/actions\/affected-gate\//],
  },
  {
    file: 'scripts/ci/ci-plan.test.mjs',
    inputs: [CI_PLANNER, CI_CONFIG],
  },
  {
    file: 'scripts/ci/pr-blast-radius.test.mjs',
    inputs: [WORKFLOW, CI_PLANNER, /^scripts\/ci\/pr-blast-radius\.mjs$/],
  },
  {
    file: 'scripts/ci/web-e2e-dependency-context.test.js',
    inputs: [
      WORKSPACE_MANIFEST,
      /^package\.json$/,
      /^apps\/(?:web|hive|hive-realtime|meet-realtime|supermemory)\/Dockerfile$/,
      /^scripts\/(?:check-docker-web\.js|docker-web\/prod-compose-include\.js|paused-runtimes\.js)$/,
    ],
  },
  {
    file: 'scripts/docs-audit.test.js',
    inputs: [/^scripts\/ci\/check-agent-budget\.js$/],
  },
  {
    file: 'scripts/paused-runtimes.test.js',
    inputs: [
      /^(?:package\.json|vitest\.config\.ts|renovate\.json|release-please-config\.json)$/,
      /^scripts\/(?:paused-runtimes|run-script-tests|package-update|check-docker-web|local-docs|check)\.js$/,
      /^apps\/(?:web|chat-realtime|meet-realtime)\/Dockerfile$/,
    ],
  },
  {
    file: 'scripts/ci/paused-migration-workflows.test.js',
    inputs: [
      /^(?:package\.json|\.oxfmtrc\.json|scripts\/ci\/test-shards\.js)$/,
      /^\.github\/workflows\/(?:type-check|turbo-unit-tests|oxc-check|check-migrations|tanstack-route-manifest|rust-backend|rust-verify|docker-setup-check)\.ya?ml$/,
    ],
  },
  {
    file: 'scripts/ci/check-workflow-config.test.js',
    inputs: [
      CI_CONFIG,
      /^scripts\/ci\/(?:check-workflow-config|workflow-config-core|workspace-dependency-closure)\.ts$/,
    ],
  },
  {
    file: 'scripts/ci/type-check-inline-workflow.test.js',
    inputs: [/^\.github\/workflows\/(?:type-check\.yaml|ci-check\.yml)$/],
  },
  {
    file: 'scripts/ci/security-gitleaks-suppression.test.js',
    inputs: [
      /^\.github\/(?:security\/gitleaks\.toml|workflows\/security-checks\.yaml)$/,
    ],
  },
  {
    file: 'scripts/ci/web-e2e-input-cache.test.js',
    inputs: [
      /^\.github\/workflows\/(?:e2e-smoke|mail-e2e|e2e-fixture-smoke|e2e-framework)-report-only\.yaml$/,
    ],
  },
  {
    file: 'apps/database/scripts/public-schema-catalog.test.mjs',
    inputs: [
      /^(?:apps\/database\/scripts\/public-schema-catalog\.mjs|\.github\/workflows\/public-schema-guard\.yaml)$/,
    ],
  },
  ...['api', 'gateway', 'status-api'].map((app) => ({
    file: `scripts/ci/${app}-cloudflare-workflow.test.js`,
    inputs: [new RegExp(`^\\.github/workflows/${app}-cloudflare\\.yaml$`)],
  })),
  {
    file: 'scripts/ci/worlds-cloudflare-workflow.test.js',
    inputs: [
      /^\.github\/workflows\/(?:worlds|deploy-coordinator)-cloudflare\.yaml$/,
      /^scripts\/ci\/fixtures\/cf-worker-parity\/worlds\.json$/,
    ],
  },
  {
    file: 'scripts/ci/turbo-cache-workflow.test.js',
    inputs: [CI_CONFIG, /^\.github\/workflows\/turbo-cache-cloudflare\.yaml$/],
  },
  {
    file: 'scripts/has-workspace-permission-caller-scope.test.js',
    inputs: [
      /^apps\/database\/supabase\/migrations\/[^/]+\.sql$/,
      /^\.github\/workflows\/workspace-permission-scope-contract\.yaml$/,
    ],
  },
  // Repository-wide inventories: each scans every tracked source its own path
  // rule accepts, so any edit there can change its pinned baseline. The
  // selectors reuse those rules, plus the guard's direct inputs.
  {
    file: 'scripts/check-visible-loading-text.test.js',
    inputs: [
      { test: isLoadingTextScannedPath },
      /^scripts\/(?:check-visible-loading-text\.js|visible-loading-text-baseline\.json)$/,
    ],
  },
  {
    file: 'scripts/check-ui-emoji-scope.test.js',
    inputs: [
      { test: isLocaleNamedData },
      WORKSPACE_MANIFEST,
      /^scripts\/check-ui-emoji\/scope\.js$/,
      /^scripts\/check-changed\/committed-tree\.js$/,
    ],
  },
  {
    file: 'scripts/check-ui-emoji.test.js',
    inputs: [
      /^scripts\/check-ui-emoji(?:-baseline\.json|\/[^/]+\.js(?:on)?)$/,
      /^scripts\/check-changed\/committed-tree\.js$/,
    ],
  },
  {
    file: 'scripts/meet-erase-inventory.test.mjs',
    inputs: [
      { test: ERASE_INVENTORY.scans },
      INVENTORY_GUARD_SUPPORT,
      // The guard imports the Meet usage producer, which resolves through the
      // utils manifest, and checks the generated types file it excludes.
      /^packages\/(?:utils\/package\.json|types\/src\/supabase\.ts)$/,
      /^scripts\/fixtures\/meet-erase-inventory\.json$/,
    ],
  },
  {
    file: 'scripts/meet-transcript-readers.test.mjs',
    inputs: [
      { test: TRANSCRIPT_READERS.scans },
      INVENTORY_GUARD_SUPPORT,
      /^scripts\/fixtures\/meet-transcript-readers\.json$/,
    ],
  },
  // Satellite proxy guards: each walks every app's src/proxy.ts and the files
  // it checks the proxy against.
  ...[
    ['scripts/proxy-matcher-guard.test.js', PROXY_MATCHER_GUARD],
    ['scripts/proxy-guard-parity.test.js', PROXY_GUARD_PARITY],
    [
      'scripts/satellite-locale-negotiation.test.mjs',
      SATELLITE_LOCALE_NEGOTIATION,
    ],
    ['scripts/ci/proxy-load-coverage.test.js', PROXY_LOAD_COVERAGE],
  ].map(([file, guard]) => ({
    file,
    inputs: [{ test: guard.scans }, /^scripts\/proxy-guard-scopes\.js$/],
  })),
  {
    file: 'scripts/tracked-source-files.test.mjs',
    inputs: [/^scripts\/tracked-source-files\.fixture\.mjs$/],
  },
  {
    file: 'scripts/check-changed/proxy-guard-contracts.test.js',
    inputs: [
      /^scripts\/(?:proxy-guard-scopes|check-changed\/ci-contracts)\.js$/,
    ],
  },
  {
    file: 'scripts/ci/shadcn-lint.test.mjs',
    inputs: [
      /^(?:\.oxlintrc\.shadcn\.json|scripts\/ci\/shadcn-lint\.baseline\.json)$/,
    ],
  },
  // The planner selects with these guards' path rules, so a rule change must
  // rerun the planner's own contract cases.
  {
    file: 'scripts/check-changed/ci-contracts.test.js',
    inputs: [
      /^scripts\/(?:meet-inventory-scopes|check-visible-loading-text)\.js$/,
    ],
  },
];

function selectedContractTests(changes) {
  const files = changes.map(({ file }) => file);
  const workspaceInventoryChanged = changes.some(
    ({ file, status }) =>
      (status === 'A' || status === 'D') && WORKSPACE_FILE.test(file)
  );
  const appInventoryChanged = changes.some(
    ({ file, status }) =>
      (status === 'A' || status === 'D') && APP_FILE.test(file)
  );
  return CONTRACT_TESTS.filter(
    ({ inputs, changesWorkspaceInventory, changesAppInventory }) =>
      (changesWorkspaceInventory && workspaceInventoryChanged) ||
      (changesAppInventory && appInventoryChanged) ||
      files.some((file) => inputs.some((input) => input.test(file)))
  ).map(({ file }) => file);
}

function catalogSourcePaths(context) {
  if (!context.readSource || !context.exists(CATALOG)) return [];
  try {
    const { flags } = JSON.parse(context.readSource(CATALOG));
    return Array.isArray(flags)
      ? flags.flatMap((flag) =>
          Array.isArray(flag?.sources)
            ? flag.sources.filter(
                (source) =>
                  typeof source === 'string' &&
                  /^(apps|packages|config)\//.test(source)
              )
            : []
        )
      : [];
  } catch {
    // A changed malformed catalog is selected by its own path. Vitest
    // reports the validation failure.
    return [];
  }
}

function featureFlagCatalogStep(files, context) {
  const inputs = [
    /^config\/feature-flag(?:s|-catalog)\.json$/,
    /^packages\/feature-flags\/(?:src\/(?:catalog(?:\.test)?\.ts|lifecycle\.mjs|runtime-policy\.ts|registry\.generated\.ts)|vitest\.config\.ts|package\.json)$/,
    /^packages\/utils\/src\/feature-flags\//,
    /^apps\/admin\/src\/(?:app\/\[locale\]\/\(dashboard\)\/\[wsId\]\/secrets\/constants\.ts|lib\/(?:topic-announcements|mobile-deployment\/constants)\.ts)$/,
    /^apps\/mobile\/lib\/core\/config\/env\.dart$/,
  ];
  const sourcePaths = new Set(catalogSourcePaths(context));
  if (
    !files.some(
      (file) =>
        sourcePaths.has(file) || inputs.some((pattern) => pattern.test(file))
    )
  )
    return null;
  return vitestStep({
    id: 'vitest:feature-flag-catalog',
    label: 'feature flag catalog coverage',
    cwd: 'packages/feature-flags',
    tests: ['src/catalog.test.ts'],
    inputPaths: ['config', ...sourcePaths],
  });
}

function vitestStep({ id, label, cwd, tests, inputPaths }) {
  return {
    id,
    label,
    cwd,
    command: 'bun',
    args: ['x', '--no-install', 'vitest', 'run', '--maxWorkers=2', ...tests],
    explicitVitestTests: tests,
    inputPaths,
    heavy: true,
  };
}

function seoContractStep(files) {
  const inputs = [
    APP_MANIFEST,
    /^scripts\/app-directories\.json$/,
    /^packages\/utils\/(?:package\.json|vitest\.config\.ts|src\/(?:seo-policy\.json|(?:seo|next-config)(?:\.test)?\.ts|common\/(?:metadata(?:\.test)?|apex-metadata-assets)\.ts))$/,
    /^apps\/[^/]+\/(?:next\.config\.ts|next-config\.[\w.-]+\.ts|public\/(?:robots\.txt|sitemap\.xml)|src\/app\/(?:robots|sitemap)\.ts)$/,
    /^apps\/[^/]+\/src\/app\/(?:\[locale\]\/)?layout\.tsx$/,
    /^apps\/(?:apps|learn|teach|tools)\/src\/app\/\[locale\]\/page\.tsx$/,
    /^apps\/tools\/src\/app\/\[locale\]\/(?:qr|random)\/page\.tsx$/,
    /^apps\/storefront\/src\/app\/\[locale\]\/\[storeSlug\]\/\(shop\)\/(?:products\/\[listingId\]\/)?page\.tsx$/,
    /^apps\/nova\/src\/app\/\[locale\]\/\(marketing\)\/(?:learn\/)?layout\.tsx$/,
    /^apps\/web\/src\/app\/\[locale\]\/\(marketing\)\/(?:.*\/)?layout\.tsx$/,
    /^apps\/(?:docs\/docs\.json|mobile\/web\/index\.html|web\/src\/lib\/seo\/public-routes\.generated\.json)$/,
    /^bun\.lock$/,
  ];
  if (!files.some((file) => inputs.some((pattern) => pattern.test(file))))
    return null;
  return vitestStep({
    id: 'vitest:app-seo-contracts',
    label: 'public and private SEO route contracts',
    cwd: 'packages/utils',
    tests: [
      'src/seo.test.ts',
      'src/next-config.test.ts',
      'src/common/metadata.test.ts',
    ],
  });
}

function publicFetchWorkerStep(files) {
  const inputs = [
    /^packages\/utils\/(?:package\.json|vitest\.config\.ts)$/,
    /^packages\/utils\/src\/(?:public-fetch\/(?:deadline|destination|server|worker-dns)|public-url-policy|read-bounded-response)\.ts$/,
    /^packages\/utils\/test\/public-fetch-workerd(?:\.test|-egress)\.mjs$/,
    /^packages\/ai\/src\/chat-sdk\/zalo-personal-attachment\.ts$/,
    /^apps\/(?:admin|web)\/src\/lib\/(?:ai-agents\/external-chat-attachments\.ts|chat\/link-preview\.ts|managed-cron\/|external-projects\/managed-asset-)/,
    /^apps\/web\/src\/lib\/(?:cite\/metadata-network|external-chat\/safe-control-request)\.ts$/,
    /^apps\/(?:admin\/void\.config\.ts|web\/cloudflare(?:\.config\.ts|\/vinext\/.*workers-fetch.*\.ts))$/,
    /^\.github\/workflows\/(?:infrastructure-cloudflare|web-vinext-families-build)\.yaml$/,
    /^scripts\/check-changed\/ci-contracts\.js$/,
    /^bun\.lock$/,
  ];
  if (!files.some((file) => inputs.some((pattern) => pattern.test(file))))
    return null;
  return vitestStep({
    id: 'vitest:public-fetch-workerd',
    label: 'public fetch in workerd',
    cwd: 'packages/utils',
    tests: ['test/public-fetch-workerd.test.mjs'],
  });
}

function selectedVitestContracts(files, context) {
  return [
    publicFetchWorkerStep(files),
    featureFlagCatalogStep(files, context),
    seoContractStep(files),
  ].filter(Boolean);
}

module.exports = { selectedContractTests, selectedVitestContracts, vitestStep };
