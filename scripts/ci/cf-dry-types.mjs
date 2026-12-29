import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { qualifyDeclarations } from './calendar-cf-types-proof.mjs';
import { cfCli, deploymentConfig } from './cf-dry-worker.mjs';
import { readEmittedConfig, workerConfigFrom } from './void-cf-output.mjs';

const app = fileURLToPath(new URL('../../apps/calendar/', import.meta.url));
const require = createRequire(join(app, 'package.json'));
const identifier = /^[A-Za-z_][A-Za-z0-9_]*$/u;

// Derive expected keys and types directly from the emitted manifest, independent
// of the Build Output conversion and cf's inference from the converted config.
export function bindingTypes(config) {
  const types = Object.create(null);
  function add(key, type) {
    assert.match(key, identifier);
    assert.notEqual(key, '__proto__');
    assert.ok(!Object.hasOwn(types, key), 'duplicate binding');
    types[key] = type;
  }
  add(config.assets.binding, 'Fetcher');
  for (const [key, value] of Object.entries(config.vars ?? {})) {
    assert.equal(typeof value, 'string');
    add(key, JSON.stringify(value));
  }
  for (const key of config.secrets?.required ?? []) add(key, 'string');
  for (const entry of config.services ?? []) add(entry.binding, 'Service');
  for (const entry of config.r2_buckets ?? []) add(entry.binding, 'R2Bucket');
  for (const entry of config.d1_databases ?? [])
    add(entry.binding, 'D1Database');
  for (const entry of config.durable_objects?.bindings ?? [])
    add(entry.name, 'DurableObjectNamespace');
  return types;
}

function expression({ type, ...options }) {
  switch (type) {
    case 'assets':
    case 'secret':
      return `bindings.${type}()`;
    case 'text':
      return `bindings.text(${JSON.stringify(options.value)})`;
    case 'worker':
    case 'd1':
    case 'r2':
      return `bindings.${type}(${JSON.stringify(options)})`;
    case 'durable-object':
      return `bindings.durableObject(${JSON.stringify(options)})`;
    default:
      throw new Error(`unsupported native type binding: ${type}`);
  }
}

export function generateTypes([path, name, output, ...extra]) {
  assert.equal(extra.length, 0);
  assert.match(name, identifier);
  const config = readEmittedConfig(path);
  const expectedBindings = bindingTypes(config);
  const worker = workerConfigFrom(deploymentConfig(config));
  const env = Object.entries(worker.env)
    .map(([key, binding]) => `${JSON.stringify(key)}: ${expression(binding)}`)
    .join(',\n');
  const fields = Object.entries(expectedBindings)
    .map(([key, type]) => `  ${key}: ${type};`)
    .join('\n');
  const candidate = `interface ${name} {\n${fields}\n}\n`;
  // Stage next to the workspace-owned cf and TypeScript suppliers, so both
  // cf/config and the generated module resolve under isolated Bun installs.
  const stage = mkdtempSync(join(app, '.cf-dry-types-'));
  try {
    writeFileSync(
      join(stage, 'cloudflare.config.ts'),
      `import { bindings, defineConfig } from 'cf/config';
export default defineConfig({ worker: {
  name: ${JSON.stringify(worker.name)},
  compatibilityDate: ${JSON.stringify(worker.compatibilityDate)},
  compatibilityFlags: ${JSON.stringify(worker.compatibilityFlags)},
  workersDev: ${JSON.stringify(worker.workersDev)},
  env: { ${env} }
} });\n`
    );
    execFileSync(
      process.execPath,
      [
        cfCli(),
        'workers',
        'types',
        '--no-include-runtime',
        '--mode',
        'production',
      ],
      {
        cwd: stage,
        env: {
          PATH: process.env.PATH,
          CF_SEND_TELEMETRY: 'false',
          HOME: stage,
        },
        timeout: 120_000,
      }
    );
    const tsPath = require.resolve('typescript/package.json');
    const ts = JSON.parse(readFileSync(tsPath, 'utf8'));
    qualifyDeclarations({
      stage,
      generated: readFileSync(
        join(stage, '.cloudflare/types/index.d.ts'),
        'utf8'
      ),
      candidate: `${candidate}type CloudflareEnv = ${name};\n`,
      expectedBindings,
      compiler: resolve(dirname(tsPath), ts.bin.tsc),
      workersTypes: require.resolve('@cloudflare/workers-types/index.d.ts'),
      execute: spawnSync,
    });
    writeFileSync(output, candidate, { flag: 'wx' });
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
)
  generateTypes(process.argv.slice(2));
