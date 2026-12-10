import assert from 'node:assert/strict';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readRegularFileSync } from '../safe-fs.js';

export const BUILD_OUTPUT_PREFIX = '.cloudflare/output/v1/';

/**
 * Checks the deployment account against the sealed v1 Build Output before a
 * Cloudflare operation. Credentialed operations require a non-blank account
 * (`required`, the default). An artifact that embeds no account skips only the
 * comparison. Messages never include either account or any credential.
 */
export function assertBuildOutputAccount(
  buildRoot,
  accountId,
  { required = true } = {}
) {
  const present = typeof accountId === 'string' && accountId.trim() !== '';
  if (!present) {
    assert.ok(
      !required,
      'CLOUDFLARE_ACCOUNT_ID is required for a credentialed Cloudflare publication'
    );
    return;
  }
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

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    assertBuildOutputAccount(
      process.argv[2] ?? '.',
      process.env.CLOUDFLARE_ACCOUNT_ID
    );
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
