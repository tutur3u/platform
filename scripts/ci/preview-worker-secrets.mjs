import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export function missingSecrets(worker, required, account, run = spawnSync) {
  assert.ok(['tuturuuu-backend', 'tuturuuu-tanstack-web'].includes(worker));
  assert.ok(/^[a-f0-9]{32}$/u.test(account));
  assert.ok(Array.isArray(required) && required.length > 0);
  assert.ok(required.every((name) => /^[A-Z][A-Z0-9_]*$/u.test(name)));
  const result = run(
    resolve('node_modules/.bin/cf'),
    ['workers', 'secrets', 'list', '--worker', worker],
    { encoding: 'utf8', timeout: 30_000, stdio: ['ignore', 'pipe', 'pipe'] }
  );
  if (result.error || result.status !== 0)
    throw Error('secret inventory failed');
  let rows;
  try {
    rows = JSON.parse(result.stdout);
  } catch {
    throw Error('invalid secret inventory');
  }
  if (
    !Array.isArray(rows) ||
    rows.some((row) => typeof row?.name !== 'string' || !row.name)
  )
    throw Error('invalid secret inventory');
  const present = new Set(rows.map((row) => row.name));
  return required.filter((name) => !present.has(name));
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [worker, names, file] = process.argv.slice(2);
  const missing = missingSecrets(
    worker,
    JSON.parse(names),
    process.env.CLOUDFLARE_ACCOUNT_ID
  );
  writeFileSync(file, missing.map((name) => name + '\n').join(''), {
    mode: 0o600,
  });
}
