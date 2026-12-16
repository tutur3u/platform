// Apps whose Worker forwards credentialed API paths to Web and holds no
// coordination secret stay out of the slot and the signer switch only while
// both stay true.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  COORDINATION_EXCLUDED_APPS,
  COORDINATION_NON_CONSUMER_WORKERS,
  COORDINATION_SATELLITES,
  COORDINATION_SLOT_IGNORING,
  COORDINATION_UNROUTED_WORKERS,
  COORDINATION_WEB_DELEGATED,
} from './app-coordination-inventory.mjs';
import {
  delegationViolations,
  workspaceResolver,
} from './app-coordination-web-delegated.mjs';
import { resolveSharedSecret } from './shared-secret-targets.mjs';

const repoRoot = join(import.meta.dirname, '../..');

function trackedFiles(path) {
  const result = spawnSync('git', ['ls-files', '-z', '--', path], {
    cwd: repoRoot,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.split('\0').filter(Boolean);
}

const read = (path) => readFileSync(join(repoRoot, path), 'utf8');

const delegated = Object.entries(COORDINATION_WEB_DELEGATED).map(
  ([app, entry]) => ({ app, ...entry })
);

test('a delegated app holds no coordination secret and its guard defers to Web', () => {
  assert.ok(delegated.length > 0);
  for (const entry of delegated) {
    const files = [
      ...trackedFiles(`apps/${entry.app}`),
      ...trackedFiles(entry.workflow),
    ];
    assert.ok(files.length > 10, `${entry.app} has tracked files`);
    const resolve = workspaceResolver(repoRoot, entry.app);
    const reached = new Set();
    const recording = (specifier, from) => {
      const targets = resolve(specifier, from);
      for (const target of targets ?? [])
        if (target.startsWith('packages/')) reached.add(target);
      return targets;
    };
    assert.deepEqual(delegationViolations(entry, files, read, recording), []);
    // The walk follows the shared packages the Worker runs, and the bridge
    // shims its config aliases.
    const packages = new Set([...reached].map((path) => path.split('/')[1]));
    for (const name of ['start-bridge', 'supabase', 'utils'])
      assert.ok(packages.has(name), `the scan reaches packages/${name}`);
    for (const shim of ['next/headers.ts', 'next/server.ts'])
      assert.ok(reached.has(`packages/start-bridge/src/${shim}`), shim);
  }
});

test('a delegated app is neither a target nor another kind of exclusion', () => {
  const workers = (secret) =>
    resolveSharedSecret({
      secret,
      environment: 'production',
      root: repoRoot,
    }).workers.map(({ name }) => name);
  const slot = workers('APP_COORDINATION_TOKEN_NEXT_SECRET');
  const signer = workers('APP_COORDINATION_TOKEN_SIGNER');
  for (const { app, worker } of delegated) {
    for (const table of [
      COORDINATION_SATELLITES,
      COORDINATION_EXCLUDED_APPS,
      COORDINATION_SLOT_IGNORING,
    ])
      assert.ok(!Object.hasOwn(table, app), app);
    for (const table of [
      COORDINATION_UNROUTED_WORKERS,
      COORDINATION_NON_CONSUMER_WORKERS,
    ])
      assert.ok(!Object.hasOwn(table, worker), worker);
    assert.ok(!slot.includes(worker), `${worker} is a slot target`);
    assert.ok(!signer.includes(worker), `${worker} is a signer target`);
  }
});
