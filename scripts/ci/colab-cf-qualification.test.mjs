import assert from 'node:assert/strict';
import {
  globSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { checkColabSource, qualifyColab } from './colab-cf-qualification.mjs';
import { readJsonc } from './gateway-deploy-config.mjs';

const app = fileURLToPath(new URL('../../apps/colab/', import.meta.url));
const configs = globSync('*.jsonc', { cwd: app });
assert.equal(configs.length, 1);
const source = readJsonc(app + configs[0]);

test('Colab protects its domain, SQLite history and SPA routes', () => {
  checkColabSource(source);
  for (const mutate of [
    (c) => {
      c.account_id = '0'.repeat(32);
    },
    (c) => c.routes.pop(),
    (c) => c.migrations.push({ tag: 'v2' }),
    (c) => c.migrations[0].new_sqlite_classes.pop(),
    (c) => c.durable_objects.bindings.pop(),
    (c) => c.secrets.required.pop(),
    (c) => c.assets.run_worker_first.pop(),
    (c) => delete c.assets.not_found_handling,
  ]) {
    const candidate = structuredClone(source);
    mutate(candidate);
    assert.throws(() => checkColabSource(candidate));
  }
});

test('rejects unbaked bundles and extra modules', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'colab-cf-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const bundle = join(root, 'bundle');
  mkdirSync(bundle);
  const qualify = () =>
    qualifyColab(app + configs[0], bundle, join(root, 'cf'), 'a'.repeat(40));
  writeFileSync(join(bundle, 'worker.js'), 'export default {};');
  await assert.rejects(qualify, /missing baked commit/);
  writeFileSync(join(bundle, 'extra.js'), 'export default {};');
  await assert.rejects(qualify, /unexpected Colab bundle file/);
});
