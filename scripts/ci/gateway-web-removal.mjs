import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  committedMountBases,
  pendingWebMounts,
  readCommittedConfig,
  resolveActiveMounts,
  SESSIONLESS_MOUNTS,
  WEB_ACTIVATION_APPS,
} from '../active-app-mounts.mjs';
import { familyBinding, parseFlagged } from './gateway-deploy-config.mjs';
import { servingWebMountNames } from './web-mount-publication.mjs';
import {
  cloudflareMountRead,
  readServingWorker,
} from './web-mount-serving.mjs';

const GATEWAY = 'tuturuuu-gateway';
const VINEXT = JSON.parse(
  readFileSync(
    new URL('../../apps/web/cloudflare/vinext/families.json', import.meta.url),
    'utf8'
  )
);

export async function verifyGatewayWebRemoval({
  app,
  expected,
  read,
  gatewaySnapshot,
  families = VINEXT.families,
}) {
  assert.ok(
    WEB_ACTIVATION_APPS.includes(app) || SESSIONLESS_MOUNTS.has(`/${app}`)
  );
  assert.ok(
    !expected.includes(app),
    `${app}: Web's removal list still advertises the mount`
  );
  const gateway = await readServingWorker(GATEWAY, read);
  if (gatewaySnapshot) {
    for (const key of ['versionId', 'deploymentId']) {
      assert.equal(
        gateway.serving[key],
        gatewaySnapshot[key],
        'Serving gateway changed since rollback qualification'
      );
    }
  }
  const bindings = gateway.version.resources.bindings;
  const flags = bindings.filter(({ name }) => name === 'GATEWAY_WEB_FAMILIES');
  assert.equal(flags.length, 1, 'Missing serving Web family inventory');
  assert.equal(flags[0].type, 'plain_text');
  const routed = new Set([...parseFlagged(flags[0].text), 'web-rest']);
  const owners = families.filter(({ id }) => routed.has(id));
  const required = ['api-core', 'public-auth', 'dashboard', 'dashboard-apps'];
  // A route whose family is disabled is served by web-rest.
  for (const id of required)
    assert.ok(families.some((family) => family.id === id));
  const versions = await Promise.all(
    owners.map(async ({ id, worker }) => {
      const services = bindings.filter(
        ({ name }) => name === familyBinding(id)
      );
      assert.equal(services.length, 1, `${id}: missing live service binding`);
      assert.equal(services[0].type, 'service');
      assert.equal(services[0].service, worker);
      assert.ok(
        [undefined, 'production'].includes(services[0].environment),
        `${id}: unsupported Web service environment`
      );
      const { serving, version } = await readServingWorker(worker, read);
      assert.deepEqual(
        servingWebMountNames(version).sort(),
        [...expected].sort(),
        `${id}: serving Web artifact has a different active-mount list`
      );
      return { family: id, ...serving };
    })
  );
  const after = await readServingWorker(GATEWAY, read);
  assert.deepEqual(
    after.serving,
    gateway.serving,
    'Gateway moved during Web readback'
  );
  return { app, expected, gateway: gateway.serving, families: versions };
}

async function main([app, planPath]) {
  assert.ok(
    app && planPath,
    'Usage: gateway-web-removal <app> <qualified-receipt.json>'
  );
  const plan = JSON.parse(readFileSync(planPath, 'utf8'));
  assert.equal(plan.app, app);
  assert.ok(
    pendingWebMounts().has(`/${app}`) || SESSIONLESS_MOUNTS.has(`/${app}`),
    'Land the Web deactivation before attempting the gateway rollback'
  );
  const registry = await import('../../packages/utils/src/app-mounts.ts');
  const expected = resolveActiveMounts(
    committedMountBases(readCommittedConfig()),
    registry
  );
  const evidence = await verifyGatewayWebRemoval({
    app,
    expected,
    gatewaySnapshot: plan.serving,
    read: cloudflareMountRead(process.env.VINEXT_MOUNT_READ_TOKEN),
  });
  process.stdout.write(JSON.stringify(evidence, null, 2) + '\n');
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}
