import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { approvalSummary } from './approval-summary.mjs';

const digest = (digit) => digit.repeat(64);
const release = {
  source: 'a'.repeat(40),
  version: '0.27.61',
  build: '1000043',
  evidence: digest('e'),
  actor: 'vhpx',
  requested: 'windows,macos,linux',
  tested: { windows: digest('1'), macos: digest('2'), linux: digest('3') },
};

test('the approver sees the commit, every tested digest and unsigned Windows', () => {
  const page = approvalSummary(release);
  for (const value of [release.source, ...Object.values(release.tested)])
    assert.ok(page.includes(`\`${value}\``));
  assert.match(page, /\| Windows \|.*\| \*\*NOT signed\.\*\*/);
  assert.match(page, /\| macOS \|.*\| Signed and notarized \|/);
  assert.match(page, /No platform is left out/);
  assert.match(page, /already public for this build stay as they are/);
});

test('a platform that failed is named, never listed as tested', () => {
  const page = approvalSummary({
    ...release,
    tested: { macos: digest('2'), windows: '', linux: undefined },
  });
  assert.match(page, /\*\*Left out: Windows, Linux\.\*\*/);
  assert.doesNotMatch(page, /\| Windows \||\| Linux \|/);
  const automatic = approvalSummary({
    ...release,
    actor: 'github-actions[bot]',
    requested: 'macos',
    tested: { macos: digest('2') },
  });
  assert.match(automatic, /No platform is left out/);
});

test('an incomplete or contradictory release asks for no approval', () => {
  for (const change of [
    { source: 'main' },
    { version: '' },
    { build: undefined },
    { evidence: '' },
    { actor: 'x](https://example.com)' },
    { requested: '' },
    { requested: 'macos' },
    { tested: {} },
    { tested: { macos: 'short' } },
  ])
    assert.throws(() => approvalSummary({ ...release, ...change }));
});

test('a rerun by another account keeps the first starter and its platforms', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'desktop-starter-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const select = (starter) => {
    const output = join(root, 'output');
    writeFileSync(output, '');
    const { status } = spawnSync(
      process.execPath,
      [fileURLToPath(new URL('./platforms.mjs', import.meta.url))],
      {
        env: {
          PATH: process.env.PATH,
          GITHUB_OUTPUT: output,
          GITHUB_RUN_ATTEMPT: '2',
          GITHUB_TRIGGERING_ACTOR: 'vhpx',
          DESKTOP_BETA_PLATFORMS: 'windows,linux',
          STARTED_BY: starter,
        },
      }
    );
    return [status, readFileSync(output, 'utf8').split('\n')[0]];
  };
  assert.deepEqual(select('github-actions[bot]'), [0, 'platforms=macos']);
  assert.deepEqual(select('vhpx'), [0, 'platforms=windows,macos,linux']);
  assert.deepEqual(select(''), [1, '']);
});
