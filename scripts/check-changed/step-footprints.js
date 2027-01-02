// What each step reads and writes, which decides the steps that may overlap.
//
// `tree` is the source that Git tracks or would track. `build` is the ignored
// output of workspace builds: `dist`, `.turbo`, `*.tsbuildinfo` and generated
// types. A step that is not described here runs alone, so a new step is safe
// before anyone classifies it. Only add a step after reading what it does.

const { TIMING_SENSITIVE_TESTS } = require('../run-script-tests.js');
const { isBuildFreeTest } = require('./build-free-tests.js');

// Source scans. They write only in their `--write` or generate mode, which the
// gate never uses, and they load no built package.
const SCANS = new Set([
  'agent-guidance-paths',
  'api-registry',
  'api-route-wrappers',
  'app-seo',
  'browser-session-surface',
  'canonical-links',
  'canonical-routes',
  'cli-usage-ratchet',
  'codex-plugin',
  'contacts-route-manifest',
  'crypto-update-encoding',
  'csv-export-safety',
  'docs-audit',
  'docs-deletions',
  'docs-inventory',
  'fetch-receiver',
  'gateway-routes',
  'i18n-key-parity',
  'i18n-namespace',
  'i18n-rendered-keys',
  'i18n-rendered-settings',
  'i18n-sort',
  'i18n-translation-check',
  'internal-app-auth',
  'meet-ai-containment',
  'meet-tsconfig-routes',
  'migration-timestamps',
  'mobile-api-mappings',
  'mobile-assistant-compat-fold',
  'mobile-lucide-sync',
  'mobile-shadcn-ratchet',
  'mounted-client-api',
  'native-dialogs',
  'oxfmt',
  'oxlint',
  'package-release-dependencies',
  'partial-update-schemas',
  'public-schema',
  'route-segment-config',
  'satellite-api-catchall',
  'satellite-cookie-auth',
  'sdk-portable',
  'server-console',
  'shadcn-lint',
  'source-size',
  'staging-hosts',
  'start-bridge',
  'ui-emoji',
  'web-route-manifest',
]);

// These tests create files in the source tree that Git does not ignore, so a
// scan that runs beside them could read a half-written fixture.
const TREE_WRITING_TESTS = new Set([
  'apps/roadmap/scripts/patch-notes-render.test.mjs',
  'scripts/ci/shadcn-lint.test.mjs',
]);

const ALONE = { lane: 'alone', reads: [], writes: [] };
const SCAN = { lane: 'scan', reads: ['tree'], writes: [] };
// Vitest, Bun tests and the type-check share one lane: each uses several
// processes and the same workspace caches.
const WORKSPACE_TESTS = {
  lane: 'workspace',
  reads: ['tree', 'build'],
  writes: [],
};
const TYPE_CHECK = { ...WORKSPACE_TESTS, writes: ['build'] };

function nodeTestFootprint(step, root) {
  const files = step.args.filter((arg) => !arg.startsWith('-'));
  // Tests that measure real deadlines do not share the host with other steps.
  if (files.some((file) => TIMING_SENSITIVE_TESTS.has(file))) return ALONE;
  const buildFree = files.every((file) => isBuildFreeTest(root, file));
  return {
    lane: 'node',
    reads: buildFree ? ['tree'] : ['tree', 'build'],
    writes: files.some((file) => TREE_WRITING_TESTS.has(file)) ? ['tree'] : [],
  };
}

function footprintOf(step, root) {
  const { id } = step;
  if (SCANS.has(id) || id.startsWith('start-bridge:')) return SCAN;
  if (id === 'type-check') return TYPE_CHECK;
  if (id === 'meet-durable-room-tests' || /^(?:vitest|bun-test):/.test(id))
    return WORKSPACE_TESTS;
  if (id === 'script-tests' || id === 'migration-guard-tests')
    return nodeTestFootprint(step, root);
  return ALONE;
}

/** Whether two steps must run one after the other, in their planned order. */
function conflicts(a, b) {
  const touches = (writer, other) =>
    writer.writes.some(
      (area) => other.reads.includes(area) || other.writes.includes(area)
    );
  return (
    a.lane === 'alone' || b.lane === 'alone' || touches(a, b) || touches(b, a)
  );
}

module.exports = { TREE_WRITING_TESTS, conflicts, footprintOf };
