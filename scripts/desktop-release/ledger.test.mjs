import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ledger } from './ledger.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
const c = 'c'.repeat(64),
  r = 'a'.repeat(64);
if (process.argv[2] === '--consume-fixture') {
  const l = ledger(process.argv[3], () => 150);
  console.log(l.consume(c, 200, r));
  l.close();
} else
  test('only one issued receipt is spent across concurrent processes and restart', async (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'canary-fixture-'));
    t.after(() => rmSync(dir, { recursive: true }));
    const path = dir + '/fixture.db';
    let now = 100;
    const l = ledger(path, () => now);
    assert.equal(l.consume(c, 200, r), false);
    assert.ok(l.issue(c, r, 100, 200));
    assert.equal(l.consume(c, 200, c), false);
    assert.equal(l.consume(c, 199, r), false);
    for (now of [99, 200]) assert.equal(l.consume(c, 200, r), false);
    l.close();
    const run = () =>
      promisify(execFile)(process.execPath, [
        fileURLToPath(import.meta.url),
        '--consume-fixture',
        path,
      ]);
    const results = await Promise.all([run(), run()]);
    assert.deepEqual(results.map((x) => x.stdout.trim()).sort(), [
      'false',
      'true',
    ]);
    const again = ledger(path, () => 150);
    assert.equal(again.issue(c, r, 100, 200), false);
    assert.equal(again.consume(c, 200, r), false);
    again.close();
  });
