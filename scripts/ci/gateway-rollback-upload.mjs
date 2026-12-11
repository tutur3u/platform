import assert from 'node:assert/strict';
import { cpSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const NAME = /^[a-zA-Z_][a-zA-Z0-9_]*$/u;
const SERVICE = /^[a-zA-Z0-9][a-zA-Z0-9_-]*$/u;

/** The pinned cf schema omits service environments. Use a version config for them. */
export function gatewayRollbackUploadMode(config) {
  const names = new Set();
  for (const [name, text] of Object.entries(config.vars ?? {})) {
    assert.match(name, NAME);
    assert.equal(typeof text, 'string', `${name}: text var required`);
    names.add(name);
  }
  let mode = 'cf-prebuilt';
  for (const { binding, service, entrypoint, environment } of config.services ??
    []) {
    assert.match(binding, NAME);
    assert.ok(!names.has(binding), `${binding}: duplicate upload binding`);
    names.add(binding);
    assert.match(service, SERVICE);
    if (entrypoint !== undefined) assert.match(entrypoint, NAME);
    if (environment !== undefined && environment !== 'production') {
      assert.match(environment, SERVICE, 'Invalid service environment');
      mode = 'version-config';
    }
  }
  return mode;
}

export function stageGatewayVersionConfig(output, workerConfig, deployment) {
  const worker = JSON.parse(readFileSync(join(output, workerConfig), 'utf8'));
  assert.equal(worker.name, deployment.name);
  const { mainModule, modules, type } = worker.manifest;
  assert.equal(type, 'complete');
  assert.match(mainModule, /^[a-zA-Z0-9_-]+\.m?js$/u);
  assert.deepEqual(
    modules,
    { [mainModule]: { type: 'esm' } },
    'Gateway emitted module layout requires a version upload adapter update'
  );
  const main = './worker/' + mainModule;
  cpSync(join(output, workerConfig, '../bundle'), join(output, 'worker'), {
    recursive: true,
  });
  const upload = {
    name: worker.name,
    account_id: deployment.account_id,
    main,
    no_bundle: true,
    compatibility_date: worker.compatibilityDate,
    compatibility_flags: worker.compatibilityFlags,
    limits: deployment.limits,
    observability: deployment.observability,
    vars: deployment.vars,
    services: deployment.services,
    ratelimits: deployment.ratelimits,
  };
  writeFileSync(
    join(output, 'version-upload.json'),
    JSON.stringify(upload, null, 2) + '\n',
    {
      mode: 0o600,
      flag: 'wx',
    }
  );
}
