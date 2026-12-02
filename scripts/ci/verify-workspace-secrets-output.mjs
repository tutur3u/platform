import assert from 'node:assert/strict';
import { lstatSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { readBuildOutputConfig } from './cf-worker-parity.mjs';
import { verifyWorkspaceSecretsOutput } from './workspace-secrets-output-validation.mjs';

function verifyBundle(directory, prefix = '') {
  for (const name of readdirSync(directory)) {
    const file = join(directory, name);
    const relative = prefix + name;
    const stat = lstatSync(file);
    assert.ok(
      /^[a-z0-9_@.-]+$/iu.test(name) &&
        !/container|docker|(?:^|[._-])oci(?:$|[._-])/iu.test(name)
    );
    if (stat.isDirectory()) {
      verifyBundle(file, relative + '/');
    } else {
      assert.ok(
        stat.isFile() &&
          (relative === '.vite/manifest.json' ||
            /\.(?:[cm]?js|map|wasm)$/u.test(name))
      );
    }
  }
}

try {
  const appDir = process.argv[2];
  const output = join(appDir, '.cloudflare', 'output', 'v0');
  const workerDir = join(output, 'workers', 'default');
  const config = readBuildOutputConfig(appDir);
  assert.ok(
    !readdirSync(appDir).some((name) =>
      /^wrangler(?:[.-][\w.-]+)?\.(?:jsonc?|toml)$/iu.test(name)
    )
  );
  const cloudflare = join(appDir, '.cloudflare');
  const entries = readdirSync(cloudflare).sort();
  if (entries.includes('types')) {
    const types = join(cloudflare, 'types');
    assert.ok(lstatSync(types).isDirectory());
    assert.ok(
      readdirSync(types).every(
        (name) =>
          name.endsWith('.d.ts') && lstatSync(join(types, name)).isFile()
      )
    );
  }
  assert.ok(entries.every((entry) => entry === 'output' || entry === 'types'));
  assert.deepEqual(readdirSync(join(appDir, '.cloudflare', 'output')).sort(), [
    'v0',
  ]);
  assert.deepEqual(readdirSync(output).sort(), ['config.json', 'workers']);
  assert.deepEqual(readdirSync(workerDir).sort(), [
    'bundle',
    'worker.config.json',
  ]);
  verifyBundle(join(workerDir, 'bundle'));
  verifyWorkspaceSecretsOutput(config, process.env.AI_BYOK_ENABLED === 'true');
} catch {
  console.error('Workspace Secrets Build Output rejected');
  process.exitCode = 1;
}
