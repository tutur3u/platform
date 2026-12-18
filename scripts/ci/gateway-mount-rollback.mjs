import assert from 'node:assert/strict';
import { verifyMountBindings } from '../active-app-mounts.mjs';
import {
  COMMITTED_SWITCHES,
  deployConfig,
  gatewayRateLimits,
  parseFlagged,
  stripJsonComments,
} from './gateway-deploy-config.mjs';

import { gatewayRollbackUploadMode } from './gateway-rollback-upload.mjs';

const PATHS = 'GATEWAY_MOUNTED_PATHS';
const VERSION_ID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u;
const WAVE_MOUNTS = new Set([
  'ai',
  'chat',
  'cms',
  'drive',
  'external',
  'forms',
  'git',
  'inventory',
  'playground',
  'storefront',
  'track',
  'whiteboards',
  'wiki',
]);

/** Remove one mount from the checked-in inventory, preserving other bytes. */
export function removeGatewayMount(source, app) {
  assert.ok(WAVE_MOUNTS.has(app), 'Expected one Wave 4 app');
  const basePath = `/${app}`;
  const name = `MOUNT_${app.toUpperCase()}`;
  const committed = JSON.parse(stripJsonComments(source));
  const bindings = committed.services.filter(({ binding }) => binding === name);
  const pathList = committed.vars[PATHS];
  const paths = parseFlagged(pathList);
  assert.equal(bindings.length, 1, `${basePath}: expected one source binding`);
  assert.ok(
    paths.includes(basePath) && paths.includes(`${basePath}/*`),
    `${basePath}: missing source path pair`
  );
  const nextPaths = withoutMount(paths, basePath).join(',');
  const serviceLine = serviceLinePattern(name);
  assert.match(
    source,
    serviceLine,
    `${name}: expected a standalone binding line`
  );
  const config = source
    .replace(`"${PATHS}": "${pathList}"`, `"${PATHS}": "${nextPaths}"`)
    .replace(serviceLine, '');
  const parsed = JSON.parse(stripJsonComments(config));
  assert.equal(parsed.vars[PATHS], nextPaths);
  assert.deepEqual(
    parsed.services,
    committed.services.filter(({ binding }) => binding !== name)
  );
  return { config, committed, basePath, name };
}

/** Escapes every RegExp syntax character so `value` matches literally. */
export function escapeRegExp(value) {
  return value.replace(/[\\^$.*+?()[\]{}|/]/gu, '\\$&');
}

/** Matches the standalone service-binding line for `binding`, taken literally. */
export function serviceLinePattern(binding) {
  return new RegExp(
    `^[ \\t]*\\{ "binding": "${escapeRegExp(binding)}", "service": "[^"]+" \\},\\r?\\n`,
    'mu'
  );
}

function withoutMount(paths, basePath) {
  return paths.filter((path) => path !== basePath && path !== `${basePath}/*`);
}

/**
 * Prepare a version-only upload from a captured 100%-serving gateway.
 * Source may contain unpublished mounts; only read-back paths and bindings
 * can be in the replacement version. The caller fences traffic against the
 * captured deployment and version IDs before any provider write.
 */
export function rollbackGatewayMount({ source, snapshot, app, families }) {
  const serving = snapshot.result;
  assert.equal(snapshot.success, true, 'Expected a captured serving gateway');
  assert.match(
    serving?.versionId ?? '',
    VERSION_ID,
    'Missing serving version ID'
  );
  assert.match(
    serving?.deploymentId ?? '',
    VERSION_ID,
    'Missing serving deployment ID'
  );
  assert.ok(
    Array.isArray(serving.bindings),
    'Missing serving gateway bindings'
  );
  const { config, committed, basePath, name } = removeGatewayMount(source, app);
  verifyMountBindings(committed, snapshot, basePath);

  const learnedVars = Object.fromEntries(
    serving.bindings
      .filter(({ type }) => type === 'plain_text')
      .map(({ name, text }) => [name, text])
  );
  const nextPaths = withoutMount(
    parseFlagged(learnedVars[PATHS]),
    basePath
  ).join(',');
  const remainingBindings = serving.bindings
    .filter((binding) => binding.name !== name)
    .map((binding) =>
      binding.name === PATHS ? { ...binding, text: nextPaths } : binding
    );
  const remainingServices = remainingBindings
    .filter(({ type }) => type === 'service')
    .map(({ name: binding, service, environment, entrypoint }) => ({
      binding,
      service,
      ...(environment && environment !== 'production' ? { environment } : {}),
      ...(entrypoint === undefined ? {} : { entrypoint }),
    }));
  // Routing switches deploy only their committed value, so the rollback base
  // carries it and the serving value is replaced by it (or dropped).
  const committedVars = committed.vars ?? {};
  const switches = Object.fromEntries(
    COMMITTED_SWITCHES.filter((key) => Object.hasOwn(committedVars, key)).map(
      (key) => [key, committedVars[key]]
    )
  );
  const expectedVars = { ...learnedVars, [PATHS]: nextPaths };
  for (const key of COMMITTED_SWITCHES) {
    if (Object.hasOwn(switches, key)) expectedVars[key] = switches[key];
    else delete expectedVars[key];
  }
  const merged = deployConfig(
    {
      ...committed,
      vars: { [PATHS]: nextPaths, ...switches },
      services: remainingServices,
      ratelimits: gatewayRateLimits.filter(({ name }) =>
        remainingBindings.some((binding) => binding.name === name)
      ),
    },
    remainingBindings,
    families,
    learnedVars
  );
  assert.deepEqual(
    merged.vars,
    expectedVars,
    'Rollback must preserve serving variables'
  );
  assert.deepEqual(
    merged.services,
    remainingServices.sort((a, b) => a.binding.localeCompare(b.binding)),
    'Rollback must preserve serving services'
  );
  return {
    sourceConfig: config,
    deployConfig: merged,
    uploadMode: gatewayRollbackUploadMode(merged),
    serving: {
      deploymentId: serving.deploymentId,
      versionId: serving.versionId,
    },
  };
}
