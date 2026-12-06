#!/usr/bin/env node
/**
 * Seals the emitted Worker artifact (`.cloudflare/output`) with a SHA-256
 * manifest, restores it into a fresh directory, and proves the restored copy
 * is byte-identical and carries the dark deployment profile. The runtime test
 * then runs against the restored bundle:
 *
 *   node scripts/seal-restore-artifact.mjs <work-dir>
 *   MOUNT_SIGNER_ARTIFACT=<work-dir>/restored/v0/workers/default/bundle/index.js \
 *     vitest run src/worker-runtime.test.ts
 *
 * Usage: node scripts/seal-restore-artifact.mjs <empty-or-new-work-dir> [appDir]
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const EXPECTED_ENV = Object.freeze([
  'MOUNT_ACCEPTANCE_CALLER_KEY',
  'MOUNT_ACCEPTANCE_SIGNING_KEY',
  'SIGNER_LEDGER',
]);

function walk(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    return entry.isDirectory() ? walk(path) : [path];
  });
}

export function manifestOf(dir) {
  return walk(dir)
    .map((file) => [
      relative(dir, file),
      createHash('sha256').update(readFileSync(file)).digest('hex'),
    ])
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([path, digest]) => `${digest}  ${path}\n`)
    .join('');
}

/** The dark profile the emitted worker.config.json must carry. */
export function assertDarkProfile(config) {
  assert.equal(config.name, 'tuturuuu-mount-acceptance-signer');
  assert.equal(config.workersDev, false);
  assert.equal(config.previewUrls, false);
  for (const key of ['routes', 'domains', 'triggers', 'queues', 'crons']) {
    assert.ok(!(key in config), `emitted config declares ${key}`);
  }
  assert.deepEqual(Object.keys(config.env).sort(), [...EXPECTED_ENV]);
  assert.equal(config.env.MOUNT_ACCEPTANCE_SIGNING_KEY.type, 'secret');
  assert.equal(config.env.MOUNT_ACCEPTANCE_CALLER_KEY.type, 'secret');
  assert.equal(config.limits.cpuMs, 30);
  assert.equal(config.limits.subrequests, 4);
  assert.equal(config.observability.logs.invocationLogs, false);
  assert.deepEqual(Object.keys(config.exports), ['SignerLedger']);
}

export function sealAndRestore(workDir, appDir) {
  const output = join(appDir, '.cloudflare/output');
  assert.ok(existsSync(output), 'no emitted artifact; build first');
  assert.ok(
    !existsSync(workDir) || readdirSync(workDir).length === 0,
    'work dir must be new or empty'
  );
  const sealed = join(workDir, 'sealed');
  const restored = join(workDir, 'restored');
  mkdirSync(workDir, { recursive: true, mode: 0o700 });
  cpSync(output, sealed, { recursive: true, dereference: false });
  const manifest = manifestOf(sealed);
  assert.equal(manifest, manifestOf(output), 'sealed copy differs');
  writeFileSync(join(workDir, 'SEALED.sha256'), manifest, { mode: 0o600 });
  cpSync(sealed, restored, { recursive: true, dereference: false });
  assert.equal(manifestOf(restored), manifest, 'restored copy differs');
  const config = JSON.parse(
    readFileSync(
      join(restored, 'v0/workers/default/worker.config.json'),
      'utf8'
    )
  );
  assertDarkProfile(config);
  return {
    manifest,
    bundle: join(restored, 'v0/workers/default/bundle/index.js'),
  };
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const workDir = resolve(process.argv[2] ?? '');
  assert.ok(process.argv[2], 'usage: seal-restore-artifact.mjs <work-dir>');
  const appDir = resolve(
    process.argv[3] ?? join(fileURLToPath(import.meta.url), '..', '..')
  );
  const { manifest, bundle } = sealAndRestore(workDir, appDir);
  process.stdout.write(manifest);
  console.info(`sealed and restored: ${bundle}`);
}
