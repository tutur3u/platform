#!/usr/bin/env node

/**
 * workerd's `Cipheriv.update` and `Decipheriv.update` throw for a string that
 * has no input encoding, while Node and Bun default it to UTF-8, so tests on
 * those runtimes pass and the Worker fails. Cipher input in apps and packages
 * is a Buffer or typed array, or names its encoding.
 */

const { spawnSync } = require('node:child_process');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const {
  unsafeCipherUpdates,
} = require('./check-crypto-update-encoding/analyze.js');

const ROOT = path.resolve(__dirname, '..');
const SOURCE_FILE = /(?<!\.d)\.[cm]?[jt]sx?$/;
const CANDIDATE =
  'create(De)?[Cc]ipher|(De)?[Cc]ipher(iv|GCM|CCM|OCB|ChaCha20Poly1305)';

// Each entry exempts one call and names the task that removes it.
const ALLOWLIST = [
  {
    file: 'apps/mail/src/lib/mail/connected/crypto.ts',
    argument: 'JSON.stringify(value)',
    issue: 'GH-890 (ttr 6463cada-fc8f-45b2-a418-61664ca20101)',
  },
];

function scanRepository(root = ROOT) {
  const result = spawnSync(
    'git',
    [
      'grep',
      '--threads',
      '4',
      '--untracked',
      '-l',
      '-z',
      '-E',
      CANDIDATE,
      '--',
      'apps',
      'packages',
    ],
    { cwd: root, encoding: 'utf8' }
  );
  if (result.error) throw result.error;
  if (result.status === 1) return [];
  if (result.status !== 0)
    throw new Error('Could not inventory cipher sources');
  return result.stdout
    .split('\0')
    .filter((file) => SOURCE_FILE.test(file))
    .sort()
    .flatMap((file) =>
      unsafeCipherUpdates(
        readFileSync(path.join(root, file), 'utf8'),
        file
      ).map((offender) => ({ file, ...offender }))
    );
}

/** Splits offenders into violations and allowlist entries that match nothing. */
function applyAllowlist(offenders, allowlist = ALLOWLIST) {
  const violations = [...offenders];
  const stale = allowlist.filter((entry) => {
    const index = violations.findIndex(
      ({ file, argument }) => file === entry.file && argument === entry.argument
    );
    if (index === -1) return true;
    violations.splice(index, 1);
    return false;
  });
  return { violations, stale };
}

function main() {
  const { violations, stale } = applyAllowlist(scanRepository());
  if (violations.length > 0) {
    console.error(
      [
        "Cipher update() needs a Buffer or an input encoding; workerd rejects a bare string. Use update(Buffer.from(value, 'utf8')).",
        ...violations.map(
          ({ file, line, argument }) => `${file}:${line} update(${argument})`
        ),
      ].join('\n')
    );
  }
  if (stale.length > 0) {
    console.error(
      [
        'Remove allowlist entries that match no call from scripts/check-crypto-update-encoding.js:',
        ...stale.map(({ file, issue }) => `${file} (${issue})`),
      ].join('\n')
    );
  }
  if (violations.length > 0 || stale.length > 0) process.exitCode = 1;
}

if (require.main === module) main();

module.exports = { ALLOWLIST, applyAllowlist, scanRepository };
