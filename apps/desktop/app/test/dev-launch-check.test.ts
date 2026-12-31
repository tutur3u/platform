import assert from 'node:assert/strict';
import {
  chmodSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
} from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { reportPlanner } from '../src/main/dev/launch-check.ts';

test(
  'Dev reports only the planner result for one launch',
  { skip: process.platform !== 'darwin' },
  (t) => {
    for (const ready of [false, true]) {
      const root = mkdtempSync('/private/tmp/tuturuuu-dev-');
      t.after(() => rmSync(root, { recursive: true }));
      const folder = join(root, 'fixture');
      const file = join(folder, 'planner');
      reportPlanner(folder, 1010, ready);
      assert.equal(existsSync(file), false);
      const target = mkdtempSync('/private/tmp/tuturuuu-dev-ab');
      t.after(() => rmSync(target, { recursive: true }));
      chmodSync(target, 0o755);
      reportPlanner(target, 1010, ready);
      assert.equal(existsSync(join(target, 'planner')), false);
      chmodSync(target, 0o700);
      reportPlanner(target, 1010, ready);
      assert.equal(
        readFileSync(join(target, 'planner'), 'utf8'),
        `${process.pid}:1010:${ready ? 'ready' : 'closed'}`
      );
    }
  }
);
