const expression = (body) => `\${{ ${body} }}`;
// Exact input sets prevent these exceptions from admitting new paths or keys.
const exemptions = [
  ...[
    ['rust-backend.yml', 'docker', undefined],
    [
      'docker-setup-check.yaml',
      'verify',
      { 'driver-opts': 'image=moby/buildkit:buildx-stable-1' },
    ],
    ...['prepare-e2e-images', 'e2e', 'migration-e2e'].map((job) => [
      'e2e-tests.yaml',
      job,
      undefined,
    ]),
  ].map(([file, job, inputs]) => ({
    file,
    job,
    uses: 'docker/setup-buildx-action@',
    with: inputs,
    reason:
      'Explicit Buildx executable-only cache exemption; the action defaults cache-binary to true, independently of Docker layer exports.',
  })),
  ...['verify'].map((job) => ({
    file: 'rust-backend.yml',
    job,
    uses: 'Swatinem/rust-cache@',
    with: {
      'shared-key': 'backend',
      key: 'native-and-worker',
      workspaces: 'apps/backend -> target',
      'save-if': expression("github.ref == 'refs/heads/main'"),
    },
    paused: true,
    reason:
      'Retained Cargo source is disabled by the Rust workflow switchboard; reactivation requires reviewing this source-only classification.',
  })),

  ...['e2e', 'inventory-storefront-cache-e2e'].map((job) => ({
    file: 'e2e-tests.yaml',
    job,
    uses: 'actions/cache/save@',
    with: {
      path: 'tmp/e2e-proof-receipt.json',
      key: expression(
        job === 'e2e'
          ? 'matrix.cache_key'
          : 'needs.relevance.outputs.inventory_key'
      ),
    },
    reason:
      'Small sanitized E2E proof JSON, not dependency or Docker payloads; receipt validation has separate coverage.',
  })),
  {
    file: 'codex-plugin.yaml',
    job: 'validate',
    uses: 'actions/setup-python@',
    with: {
      'python-version': '3.13',
      cache: expression("github.ref == 'refs/heads/main' && 'pip' || ''"),
      'cache-dependency-path': 'plugins/tuturuuu/mcp/requirements.lock',
    },
    reason:
      'Explicit Python tooling download-cache exemption, scoped to the hash-pinned MCP requirements lock; no SDK/build outputs.',
  },
  {
    file: '.github/actions/setup-turbo-fallback-cache/snapshot/action.yml',
    job: 'composite',
    uses: 'actions/cache/save@',
    if: "inputs.phase == 'save' && startsWith(steps.plan.outputs.scope, 'pr-') && steps.snapshot.outputs.ready == 'true'",
    with: {
      path: `.turbo/snapshot-${expression('steps.plan.outputs.scope')}`,
      key: [
        'turbo-v3',
        expression('runner.os'),
        expression('runner.arch'),
        expression('inputs.family'),
        expression('steps.plan.outputs.scope'),
        expression('github.sha'),
      ].join('-'),
    },
    reason:
      'At most 16 MiB of task results per family from a same-repository pull request, saved in its own GitHub ref where main cannot restore them.',
  },
  ...[
    'lint',
    'type-check',
    'test',
    'test-coverage',
    'build-check',
    'security',
    'matrix-test',
  ].map((job) => ({
    file: 'discord-python-ci.yml',
    job,
    uses: 'astral-sh/setup-uv@',
    with: {
      'enable-cache': true,
      'save-cache': expression("github.ref == 'refs/heads/main'"),
      'prune-cache': true,
      'cache-dependency-glob': 'apps/discord/uv.lock',
    },
    reason:
      'Explicit Discord uv download-cache exemption; pruned and keyed by its owning lockfile, with dedicated workflow tests.',
  })),
];

module.exports = { expression, exemptions };
