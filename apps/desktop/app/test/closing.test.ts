import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';
import {
  endsQuietly,
  goesOn,
  hearFaults,
  livesWith,
} from '../src/main/closing.ts';

test('nothing runs for a window that is gone', () => {
  const window = { isGone: false, isDestroyed: () => window.isGone };
  const seen: number[] = [];
  const show = livesWith(window)((one: number) => void seen.push(one));
  show(1);
  window.isGone = true;
  show(2);
  assert.deepEqual(seen, [1]);
});

test('a fault is told once, and while the app ends only written down', async () => {
  const ends = new EventEmitter();
  const lines: string[] = [];
  const told = Promise.withResolvers<void>();
  let times = 0;
  hearFaults(
    ends as unknown as NodeJS.Process,
    () => {
      times += 1;
      return told.promise;
    },
    (line) => void lines.push(line)
  );
  const fault = () =>
    ends.emit('uncaughtException', new Error('/a/path and words'));
  endsQuietly();
  fault();
  assert.equal(times, 0);
  assert.match(
    lines[0]!,
    /^\[app\] A fault while closing: closing\.test\.ts:\d+$/
  );
  // It did not end after all, so a fault is one again.
  goesOn();
  fault();
  fault();
  assert.equal(times, 1);
  assert.match(lines[2]!, /^\[app\] A fault: closing\.test\.ts:\d+$/);
  told.resolve();
  await new Promise((resolve) => setImmediate(resolve));
  fault();
  assert.equal(times, 2);
});
