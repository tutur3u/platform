const path = require('node:path');
const { AUTH_GUARDS } = require('../auth-guards.js');
const { isDirectGuidanceChange } = require('../check-agent-guidance-paths.js');
const { affectsDocsInventory } = require('../generate-docs-inventory.js');
const { cliUsageRatchetSteps } = require('./cli-usage-ratchet.js');
const { i18nUsageSteps } = require('./i18n-usage.js');
const {
  routeRegistrySteps,
  startBridgeSteps,
} = require('./route-registries.js');

const { MOBILE_PREFIX } = require('./plan-paths.js');

const OXC_VERSION = '0.74.0';
const OXC_FILE = /\.(?:[cm]?[jt]sx?|jsonc?|css|graphql|gql|mdx?|ya?ml|html)$/;
const OXC_IGNORED_FORMATS = new Set(
  require('../../.oxfmtrc.json')
    .ignorePatterns.filter((pattern) => /^\*\*\/\*\.[a-z]+$/.test(pattern))
    .map((pattern) => pattern.slice(5))
);
const OXC_EXCLUDED = new Set([
  'node_modules',
  'dist',
  '.next',
  '.open-next',
  'coverage',
  '.worktrees',
  'tmp',
]);
function nodeStep(id, label, args, extra = {}) {
  return { id, label, command: 'node', args, ...extra };
}

function addGuardSteps({
  changes,
  context,
  all,
  present,
  selected,
  steps,
  skipped,
}) {
  const any = (pattern) => all.some((file) => pattern.test(file));
  steps.push(
    nodeStep('source-size', 'source-size (700 LOC ceiling)', [
      'scripts/check-source-size.js',
      ...(context.base ? ['--base', context.base] : []),
    ]),
    nodeStep('canonical-routes', 'mounted workspace route ownership', [
      '--test',
      'scripts/ci/canonical-routes.test.mjs',
    ]),
    nodeStep('canonical-links', 'canonical workspace links', [
      '--test',
      'scripts/ci/canonical-links.test.mjs',
      'scripts/ci/canonical-links-dynamic.test.mjs',
    ]),
    nodeStep(
      'docs-inventory',
      'generated docs inventory',
      ['scripts/generate-docs-inventory.js', '--check'],
      {
        ...(affectsDocsInventory(changes, context.root)
          ? { inputPaths: ['apps/docs/reference/repository'] }
          : {}),
        fixHint:
          'Stale documentation inventory: run `node scripts/generate-docs-inventory.js` and commit the result.',
      }
    ),
    nodeStep('app-seo', 'generated app SEO assets', [
      'scripts/generate-app-seo.js',
      '--check',
    ]),
    nodeStep('meet-tsconfig-routes', 'Meet route handlers listed in tsconfig', [
      'scripts/check-meet-tsconfig-routes.js',
    ])
  );
  if (selected.has('docs-audit')) {
    steps.push(
      nodeStep('docs-audit', 'docs navigation audit', ['scripts/docs-audit.js'])
    );
  }
  const guidanceAffected =
    context.guidanceAffected ?? ((paths) => paths.some(isDirectGuidanceChange));
  const committedRefs = context.committedRefs ?? [];
  const guidanceRefs = context.scanPushedGuidance
    ? committedRefs
    : committedRefs.filter((commit) =>
        guidanceAffected(
          context.committedChanges?.get(commit) ?? changes,
          commit
        )
      );
  if (
    context.committedRefs?.length
      ? guidanceRefs.length
      : guidanceAffected(changes)
  ) {
    steps.push(
      nodeStep(
        'agent-guidance-paths',
        'agent guidance cites existing paths',
        [
          'scripts/check-agent-guidance-paths.js',
          ...guidanceRefs.flatMap((ref) => ['--commit', ref]),
        ],
        { readsCommittedTree: guidanceRefs.length > 0 }
      )
    );
  }
  if (context.base && any(/^apps\/docs\//)) {
    steps.push(
      nodeStep('docs-deletions', 'large docs deletions are marked', [
        'scripts/check-docs-deletions.js',
        '--base',
        context.base,
      ])
    );
  }

  if (selected.has('sdk-portable')) {
    steps.push(
      nodeStep('sdk-portable', 'SDK portable source approval (no emit)', [
        'packages/sdk/scripts/portable-build.cjs',
        '--check',
      ])
    );
  }

  const formatFiles = present.filter(
    (file) =>
      OXC_FILE.test(file) &&
      !OXC_IGNORED_FORMATS.has(path.posix.extname(file).slice(1)) &&
      !file.startsWith(MOBILE_PREFIX) &&
      !file.split('/').some((segment) => OXC_EXCLUDED.has(segment)) &&
      !/routeTree\.gen\.ts$|\.bridge\.gen\.ts$/.test(file) &&
      !/^(?:\.agents\/skills\/|apps\/api\/generated\/|apps\/docs\/reference\/repository\/)/.test(
        file
      ) &&
      file !== 'packages/sdk/src/operational-search/python-adapter-code.ts'
  );
  if (
    !formatFiles.length &&
    present.some(
      (file) =>
        OXC_FILE.test(file) &&
        OXC_IGNORED_FORMATS.has(path.posix.extname(file).slice(1))
    )
  ) {
    skipped.push(['oxfmt', 'changed formats are ignored by .oxfmtrc.json']);
  }
  if (formatFiles.length) {
    const formatArgs = (...options) => [
      ...(context.oxfmtBinary ? [] : ['--yes', `oxfmt@${OXC_VERSION}`]),
      '--check',
      ...options,
      '--threads',
      '2',
      ...formatFiles,
    ];
    steps.push({
      id: 'oxfmt',
      label: `oxfmt check (${formatFiles.length} files)`,
      command: context.oxfmtBinary ?? 'npx',
      args: formatArgs(),
      // Oxfmt fails when its ignore rules exclude every file it is given. The
      // same check passes with this option only when no file was left to check.
      whenUnmatched: {
        args: formatArgs('--no-error-on-unmatched-pattern'),
        files: formatFiles,
        detail: `.oxfmtrc.json or an ignore file excludes every changed file: ${formatFiles.slice(0, 5).join(', ')}${formatFiles.length > 5 ? ` and ${formatFiles.length - 5} more` : ''}`,
      },
      fixHint: 'bun oxfmt --write <files>',
    });
    const oxcFiles = formatFiles.filter(
      (file) =>
        /\.[cm]?[jt]sx?$/.test(file) &&
        !file.split('/').some((segment) => OXC_EXCLUDED.has(segment))
    );
    if (oxcFiles.length) {
      steps.push(
        nodeStep(
          'oxlint',
          `oxlint (${oxcFiles.length} files)`,
          ['scripts/oxc.js', 'lint', ...oxcFiles],
          {}
        )
      );
    }
  }

  if (selected.has('shadcn-lint')) {
    steps.push(
      nodeStep(
        'shadcn-lint',
        'shadcn lint ratchet (apps and packages)',
        ['scripts/ci/shadcn-lint.mjs'],
        {
          heavy: true,
          fixHint:
            'Use component variants or theme tokens; `bun lint:shadcn` lists each finding.',
        }
      )
    );
  }

  for (const guard of AUTH_GUARDS) {
    const {
      name,
      script,
      scanFile,
      scanScope,
      scopeInput,
      inputs,
      committedTree,
      useBase,
    } = guard;
    const moduleDir = script.replace(/\.js$/, '/');
    const affects = (paths, commit) => {
      if (
        paths.some(
          ({ file }) =>
            file === script ||
            file === 'scripts/auth-guards.js' ||
            file.startsWith(moduleDir) ||
            inputs?.includes(file) ||
            scopeInput?.(file)
        )
      ) {
        return true;
      }
      const sources = paths.filter(({ file }) =>
        scanFile
          ? scanFile(file)
          : /^(apps|packages)\/[^/]+\/.*\.[cm]?[jt]sx?$/.test(file)
      );
      if (!sources.length) return false;
      if (!scanScope) return true;
      const includes = scanScope(context.root, commit);
      return sources.some(({ file }) => includes(file));
    };
    const fromCommit = committedTree && context.committedRefs?.length > 0;
    const refs = fromCommit
      ? context.committedRefs.filter((ref) =>
          affects(context.committedChanges?.get(ref) ?? changes, ref)
        )
      : [];
    if (fromCommit ? !refs.length : !affects(changes)) continue;
    const args = [script, ...refs.flatMap((ref) => ['--commit', ref])];
    if (useBase && context.base) args.push('--base', context.base);
    steps.push(
      nodeStep(name, name, args, {
        ...(inputs ? { inputPaths: [script, ...inputs] } : {}),
        ...(fromCommit ? { readsCommittedTree: true } : {}),
      })
    );
  }
  if (selected.has('package-release-dependencies')) {
    steps.push(
      nodeStep(
        'package-release-dependencies',
        'published package dependencies',
        ['scripts/ci/package-release-dependency-guard.js']
      )
    );
  }
  if (selected.has('i18n')) {
    steps.push(
      nodeStep('i18n-sort', 'i18n sort', ['scripts/i18n-sort.js', '--check']),
      {
        id: 'i18n-translation-check',
        label: 'i18n translation values and keys',
        command: 'bun',
        args: ['run', 'i18n:check'],
      },
      nodeStep('i18n-key-parity', 'i18n en/vi parity', [
        'scripts/i18n-key-parity.js',
      ])
    );
  }
  steps.push(...i18nUsageSteps(selected));
  if (selected.has('migration-timestamps')) {
    steps.push(
      nodeStep('migration-timestamps', 'migration timestamps', [
        'scripts/check-migration-timestamps.js',
      ])
    );
  }
  if (
    selected.has('public-schema') &&
    !steps.some((step) => step.id === 'public-schema')
  ) {
    steps.push(
      nodeStep('public-schema', 'no new public relations', [
        'scripts/check-public-schema-objects.js',
      ])
    );
  }
  if (selected.has('api-route-wrappers')) {
    steps.push(
      nodeStep('api-route-wrappers', 'legacy API route wrappers', [
        'scripts/generate-web-api-route-wrappers.js',
        '--check',
      ])
    );
  }
  if (selected.has('mobile-lucide-sync')) {
    steps.push(
      nodeStep('mobile-lucide-sync', 'mobile Lucide icons match web', [
        'scripts/check-mobile-lucide-sync.js',
      ])
    );
  }
  if (selected.has('mobile-shadcn-ratchet')) {
    steps.push(
      nodeStep('mobile-shadcn-ratchet', 'mobile shadcn import ratchet', [
        'scripts/check-mobile-shadcn-imports.js',
      ])
    );
  }
  if (selected.has('mobile-api-mappings')) {
    steps.push(
      nodeStep('mobile-api-mappings', 'mobile API mappings', [
        'scripts/check-mobile-api-mappings.js',
      ])
    );
  }
  if (selected.has('mobile-assistant-compat-fold')) {
    steps.push(
      nodeStep(
        'mobile-assistant-compat-fold',
        'mobile assistant compatibility table',
        ['apps/mobile/tool/generate_assistant_compat_fold.mjs', '--check']
      )
    );
  }
  if (selected.has('meet-ai-containment')) {
    steps.push(
      nodeStep('meet-ai-containment', 'Meet AI source pins', [
        'scripts/check-meet-ai-containment.js',
      ])
    );
  }
  if (selected.has('codex-plugin')) {
    steps.push({
      id: 'codex-plugin',
      label: 'Codex plugin packaging and documentation',
      command: 'python3',
      args: ['plugins/tuturuuu/scripts/validate_plugin.py'],
      inputPaths: [
        'plugins/tuturuuu',
        '.agents/plugins',
        '.claude-plugin',
        'apps/docs',
      ],
    });
  }
  if (selected.has('contacts-route-manifest')) {
    steps.push({
      id: 'contacts-route-manifest',
      label:
        'Contacts route manifest (apps/contacts/start-route-manifest.json)',
      command: 'bun',
      args: ['apps/contacts/cloudflare/generate-inventory.ts', '--check'],
      fixHint:
        'Stale registry: run `bun apps/contacts/cloudflare/generate-inventory.ts` and commit the result.',
    });
  }
  steps.push(
    ...routeRegistrySteps(selected),
    ...startBridgeSteps(all, context)
  );
  steps.push(...cliUsageRatchetSteps(changes, context));
}

module.exports = { OXC_VERSION, addGuardSteps, nodeStep };
