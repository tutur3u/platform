import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  lstatSync,
  mkdtempSync,
  readdirSync,
  realpathSync,
  rmSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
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

function verifySnapshot(appDir) {
  const output = join(appDir, '.cloudflare', 'output', 'v0');
  const workerDir = join(output, 'workers', 'default');
  const config = readBuildOutputConfig(appDir, { verifyEntrypoint: true });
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
}

let snapshot;
let retained = false;
try {
  const [source, option, extra] = process.argv.slice(2);
  assert.ok(
    source &&
      (option === undefined || option === '--keep-snapshot') &&
      extra === undefined
  );
  snapshot = mkdtempSync(join(realpathSync(tmpdir()), 'vault-verified-'));
  const copier = fileURLToPath(
    new URL('./restore-sealed-worker.py', import.meta.url)
  );
  execFileSync('python3', [copier, 'snapshot-vault', source, snapshot], {
    stdio: 'ignore',
    timeout: 60_000,
  });
  verifySnapshot(snapshot);
  if (option === '--keep-snapshot') {
    process.stdout.write(snapshot + '\n');
    retained = true;
  }
} catch {
  console.error('Workspace Secrets Build Output rejected');
  process.exitCode = 1;
} finally {
  if (snapshot && !retained) rmSync(snapshot, { recursive: true, force: true });
}
