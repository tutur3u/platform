const path = require('node:path');

// Generated route registries that record what the Web app serves. Each is
// derived from route source: a handler's path, its methods and, for the API
// registry, a hash of its source. A change to a route file therefore changes
// the registry even when no route is added, and a registry that was not
// regenerated fails its own CI check only on the next push that happens to
// trigger it. Every generator has a build-free `--check`; the gate runs the
// ones a change can affect (paths in scripts/ci/check-map.json).

/** `command` is run with Bun from `cwd`; `refresh` rewrites the registry. */
const ROUTE_REGISTRY_CHECKS = [
  {
    id: 'api-registry',
    label: 'API route registry (apps/api/generated)',
    cwd: 'apps/api',
    args: ['scripts/generate.ts', '--check'],
    refresh: 'bun run --cwd apps/api generate',
  },
  {
    id: 'web-route-manifest',
    label: 'Web route manifest (apps/web/start-route-manifest.json)',
    cwd: 'apps/web',
    args: ['cloudflare/generate-inventory.ts', '--check'],
    refresh: 'bun apps/web/cloudflare/generate-inventory.ts',
  },
  {
    id: 'gateway-routes',
    label: 'gateway route table (apps/gateway/src/web-routes.generated.json)',
    cwd: 'apps/web',
    args: ['cloudflare/vinext/gateway-routes.ts', '--check'],
    refresh: 'bun apps/web/cloudflare/vinext/gateway-routes.ts',
  },
];

/** The registry checks among the selected local checks, as gate steps. */
function routeRegistrySteps(selected) {
  return ROUTE_REGISTRY_CHECKS.filter((check) => selected.has(check.id)).map(
    ({ id, label, cwd, args, refresh }) => ({
      id,
      label,
      command: 'bun',
      args,
      cwd,
      fixHint: `Stale registry: run \`${refresh}\` and commit the result.`,
    })
  );
}

function touchesRegistry(workspace, config, changed) {
  const { appDir = 'src/app', api, pages, owned } = config;
  const resolve = (file) => path.posix.join(workspace, file);
  if (appDir !== null) {
    const tree = resolve(appDir).replace(/\/$/, '');
    for (const file of changed)
      if (file === tree || file.startsWith(`${tree}/`)) return true;
  }
  const outputsAndOwners = [
    api?.out,
    api?.patternsOut,
    pages?.out,
    ...Object.values(owned ?? {}),
  ];
  return outputsAndOwners.some((file) => file && changed.has(resolve(file)));
}

// The native Start workflow invokes the CLI directly. Some apps with a
// routes config have no routes:check script, or call it bridge:check.
function startBridgeSteps(files, { workspaces, exists, readSource }) {
  const generator = 'packages/start-bridge/src/codegen';
  const sharedInputs = [
    generator,
    'packages/start-bridge/src/core/endpoints.ts',
    'packages/start-bridge/src/core/route-match.ts',
  ];
  const shared = files.some(
    (file) =>
      sharedInputs.includes(file) ||
      (file.startsWith(`${generator}/`) &&
        !/\.(?:test|spec)\.[cm]?[jt]sx?$/.test(file))
  );
  const changed = new Set(files);
  const apps = [];
  for (const { workspace } of workspaces ?? []) {
    if (!workspace.startsWith('apps/')) continue;
    const config = `${workspace}/start-bridge.routes.json`;
    if (!changed.has(config)) {
      if (!exists(config)) continue;
      if (
        !shared &&
        !touchesRegistry(workspace, JSON.parse(readSource(config)), changed)
      )
        continue;
    }
    apps.push(workspace);
  }
  if (!apps.length) return [];
  const cli = `${generator}/cli.ts`;
  return [
    {
      id: apps.length === 1 ? `start-bridge:${apps[0]}` : 'start-bridge',
      label: `Start bridge registries (${apps.length} apps)`,
      command: 'bun',
      args: [cli, 'check', ...apps],
      inputPaths: [...sharedInputs, ...apps],
      fixHint: `Run \`bun ${cli} generate <app-dir>\` for each stale app and commit the result.`,
    },
  ];
}

module.exports = {
  ROUTE_REGISTRY_CHECKS,
  routeRegistrySteps,
  startBridgeSteps,
};
