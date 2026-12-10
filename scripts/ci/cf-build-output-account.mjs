import assert from 'node:assert/strict';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readRegularFileSync } from '../safe-fs.js';

export const BUILD_OUTPUT_PREFIX = '.cloudflare/output/v1/';

export function assertBuildOutputAccount(buildRoot, accountId) {
  if (!accountId) return;
  const path = join(buildRoot, BUILD_OUTPUT_PREFIX, 'config.json');
  const config = JSON.parse(readRegularFileSync(path, { encoding: 'utf8' }));
  const embedded = config.settings?.accountId;
  assert.ok(
    !Object.hasOwn(config, 'accountId'),
    'Expected v1 Build Output account settings'
  );
  assert.ok(
    embedded === undefined || embedded === accountId,
    'CLOUDFLARE_ACCOUNT_ID differs from the sealed Build Output account'
  );
}

if (process.argv[1] === fileURLToPath(import.meta.url))
  assertBuildOutputAccount(
    process.argv[2] ?? '.',
    process.env.CLOUDFLARE_ACCOUNT_ID
  );
