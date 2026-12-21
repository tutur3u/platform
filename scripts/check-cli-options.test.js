const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const {
  existsSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  readFileSync,
} = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { checkCliArgs } = require('./check-cli-options.js');

test('aggregate accepts only its documented execution flags', () => {
  assert.doesNotThrow(() => checkCliArgs([]));
  assert.doesNotThrow(() =>
    checkCliArgs([
      '--table',
      '--timing',
      '--details',
      '--run-all',
      '--force-now',
    ])
  );
});

for (const flag of [
  '--help',
  '--dry-run',
  '--dry',
  '--version',
  '--unknown',
  'unexpected',
  'unexpected\nsecond line',
]) {
  test(`aggregate rejects ${flag} before starting work or creating a queue`, () => {
    const directory = mkdtempSync(join(tmpdir(), 'validate-cli-'));
    try {
      const result = spawnSync(
        process.execPath,
        [join(__dirname, 'check.js'), flag],
        {
          env: {
            ...process.env,
            TMPDIR: directory,
            TMP: directory,
            TEMP: directory,
          },
          encoding: 'utf8',
          timeout: 5000,
        }
      );
      assert.equal(result.error, undefined);
      assert.equal(result.status, 1);
      assert.match(result.stderr, /Unknown bun validate argument:/);
      assert.ok(result.stderr.includes(JSON.stringify(flag)));
      assert.match(result.stderr, /^Usage: bun validate /);
      assert.equal(result.stderr.trimEnd().split('\n').length, 1);
      assert.doesNotMatch(result.stderr, /\n\s+at |Error:/);
      assert.equal(result.stdout, '');
      assert.deepEqual(readdirSync(directory), []);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });
}

test('tracked agent permissions keep settings.local.json untracked and enforce deny rules', () => {
  assert.equal(
    existsSync(join(__dirname, '../.claude/settings.local.json')),
    false,
    '.claude/settings.local.json must remain untracked'
  );
  const settings = JSON.parse(
    readFileSync(join(__dirname, '../.claude/settings.json'), 'utf8')
  );
  const allow = settings.permissions?.allow ?? [];
  for (const rule of [
    'Bash(bun check:*)',
    'Bash(bun validate:*)',
    'Bash(bun:*)',
    'Bash(node scripts/check.js:*)',
  ]) {
    assert.equal(allow.includes(rule), false, rule);
  }
  const deny = settings.permissions?.deny ?? [];
  for (const rule of [
    'Read(**/.env)',
    'Bash(bun sb:push*)',
    'Bash(bun sb:linkpush*)',
  ]) {
    assert.equal(deny.includes(rule), true, rule);
  }
});
