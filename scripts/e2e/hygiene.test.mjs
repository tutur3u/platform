import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  checkQuarantine,
  checkSyncBaseline,
  countSyncPatterns,
  runHygiene,
} from './hygiene.mjs';

const repoRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../..'
);
const FILE = 'apps/web/e2e/example.spec.ts';
const TITLE = 'keeps the board in sync';
const tagged = `test('${TITLE} @quarantine', async () => {});`;

function entry(overrides = {}) {
  return {
    added: '2026-12-16',
    expires: '2026-12-23',
    file: FILE,
    owner: 'lane',
    reason: 'fails first attempt',
    task: 'GH-1381',
    title: TITLE,
    ...overrides,
  };
}

function quarantine(entries, source = tagged, today = '2026-12-17') {
  return checkQuarantine({
    entries,
    sources: new Map([[FILE, source]]),
    today,
  });
}

test('the repository quarantine registry and sync baseline are clean', () => {
  // Expiry is enforced by the E2E lanes, not by the shared script suite.
  assert.deepEqual(runHygiene({ enforceExpiry: false, repoRoot }), []);
});

test('a registered, unexpired quarantine passes', () => {
  assert.deepEqual(quarantine([entry()]), []);
});

test('a quarantine longer than seven days fails', () => {
  const errors = quarantine([entry({ expires: '2026-12-24' })]);
  assert.match(errors.join('\n'), /within 7 days/);
});

test('an expired quarantine fails on the day after expiry', () => {
  assert.deepEqual(quarantine([entry()], tagged, '2026-12-23'), []);
  const errors = quarantine([entry()], tagged, '2026-12-24');
  assert.match(errors.join('\n'), /expired on 2026-12-23/);
});

test('the script suite mode skips only the expiry date', () => {
  const late = (overrides) =>
    checkQuarantine({
      enforceExpiry: false,
      entries: [entry(overrides)],
      sources: new Map([[FILE, tagged]]),
      today: '2027-01-30',
    }).join('\n');
  assert.equal(late({}), '');
  assert.match(late({ expires: '2026-12-30' }), /within 7 days/);
  assert.match(late({ task: '' }), /GH backlog id/);
});

test('added must not be in the future or after expires', () => {
  assert.match(
    quarantine([entry({ added: '2026-12-18', expires: '2026-12-20' })]).join(
      '\n'
    ),
    /added is in the future/
  );
  assert.match(
    quarantine([entry({ added: '2026-12-16', expires: '2026-12-15' })]).join(
      '\n'
    ),
    /within 7 days of added \(got -1\)/
  );
});

test('every spelling Playwright excludes needs a registry entry', () => {
  for (const source of [
    `test('${TITLE} @quarantine @slow', async () => {});`,
    `test('${TITLE}', { tag: '@quarantine' }, async () => {});`,
    `test('${TITLE}', { tag: ['@slow', '@quarantine'] }, async () => {});`,
    `// @quarantine\ntest('${TITLE}', async () => {});`,
    `test('${TITLE} @quarantined', async () => {});`,
  ]) {
    assert.match(quarantine([], source).join('\n'), /1 @quarantine tag/);
    assert.deepEqual(quarantine([entry()], source), [], source);
  }
});

test('a registry title must match a whole test title', () => {
  const errors = quarantine([entry({ title: 'in sync' })]);
  assert.match(errors.join('\n'), /"in sync" is not a test title/);
});

test('the script suite mode never reads the clock', () => {
  const errors = checkQuarantine({
    enforceExpiry: false,
    entries: [entry({ added: '2030-01-01', expires: '2030-01-08' })],
    sources: new Map([[FILE, tagged]]),
    today: '2026-12-17',
  });
  assert.deepEqual(errors, []);
});

test('a quarantine needs an owner, a reason and a GH task', () => {
  const errors = quarantine([entry({ owner: ' ', reason: '', task: '1381' })]);
  assert.match(errors.join('\n'), /missing owner/);
  assert.match(errors.join('\n'), /missing reason/);
  assert.match(errors.join('\n'), /GH backlog id/);
});

test('a tag without a registry entry fails', () => {
  assert.match(quarantine([]).join('\n'), /1 @quarantine tag\(s\) but 0/);
});

test('a registry entry without the tag in the spec fails', () => {
  const errors = quarantine([entry()], `test('${TITLE}', async () => {});`);
  assert.match(errors.join('\n'), /0 @quarantine tag\(s\) but 1/);
});

test('a registry entry for a missing file fails', () => {
  const errors = checkQuarantine({
    entries: [entry()],
    sources: new Map(),
    today: '2026-12-17',
  });
  assert.match(errors.join('\n'), /quarantined file does not exist/);
});

test('sync patterns count fixed waits and networkidle', () => {
  assert.deepEqual(
    countSyncPatterns(`
      await page.waitForTimeout(500);
      await new Promise((r) => setTimeout(r, 100));
      await new Promise<void>((resolve) => setTimeout(() => resolve(), 100));
      import { setTimeout as delay } from 'node:timers/promises';
      await page.waitForLoadState('networkidle');
      await expect(page.getByRole('button')).toBeVisible();
    `),
    { networkidle: 1, timer: 3, waitForTimeout: 1 }
  );
});

test('test timeout setters are budgets, not timers', () => {
  assert.deepEqual(
    countSyncPatterns(`
      test.setTimeout(120_000);
      test.setTimeout(smoke ? 240_000 : 600_000);
      testInfo.setTimeout(testInfo.timeout + 30_000);
      info.setTimeout(60_000);
      window.setTimeout(done, 10);
      await new Promise((r) => info.setTimeout(r, 500));
      await new Promise((r) => test.setTimeout(r, 500));
    `),
    { timer: 3 }
  );
});

test('a new fixed wait above the baseline fails', () => {
  const sources = new Map([[FILE, 'await page.waitForTimeout(1);']]);
  assert.match(
    checkSyncBaseline({ baseline: {}, sources }).join('\n'),
    /1 waitForTimeout wait\(s\), baseline 0/
  );
});

test('removing a fixed wait requires lowering the baseline', () => {
  const sources = new Map([[FILE, 'await expect(page).toHaveURL(/x/);']]);
  const errors = checkSyncBaseline({
    baseline: { [FILE]: { waitForTimeout: 1 } },
    sources,
  });
  assert.match(
    errors.join('\n'),
    /lower scripts\/e2e\/sync-baseline.json to 0/
  );
});

test('a baseline row for a deleted file fails', () => {
  const errors = checkSyncBaseline({
    baseline: { [FILE]: { networkidle: 1 } },
    sources: new Map(),
  });
  assert.match(errors.join('\n'), /not found; remove it/);
});
