import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { stayedText } from '../src/shared/update-stays.ts';
import { createStays } from '../src/main/updates/stays.ts';

test('the log names the first reason of each try, and only when it changes', (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'stays-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const path = join(folder, 'update-stays.log');
  const stays = createStays(() => new Date(0));
  stays.keep(path);
  const lines = () =>
    readFileSync(path, 'utf8')
      .trim()
      .split('\n')
      .map((line) => line.replace('1970-01-01T00:00:00.000Z ', ''));
  const tries = (by: 'press' | 'idle', ...why: ('silent' | 'used')[]) => {
    stays.begin(by);
    for (const one of why) stays.because(one);
    stays.end(false);
  };
  // Outside a try nobody asked, so nothing is kept.
  assert.equal(stays.because('open'), false);
  assert.equal(stays.last, null);
  for (let i = 0; i < 3; i++) tries('idle', 'silent', 'used');
  // Waiting for the person to stop is no refusal.
  tries('idle', 'used');
  tries('press');
  stays.begin('press');
  assert.equal(stays.blocked('draft'), false);
  stays.end(false);
  stays.begin('press');
  assert.equal(stays.blocked(false), true);
  stays.end(true);
  assert.deepEqual(lines(), [
    'idle silent',
    'press other',
    'press draft',
    'press restarts',
  ]);
  if (process.platform !== 'win32')
    assert.equal(statSync(path).mode & 0o777, 0o600);
  for (let i = 0; i < 150; i++) {
    tries('press', 'silent');
    tries('press');
  }
  assert.equal(lines().length, 200);
});

test('a file that cannot be written stops no restart', (t) => {
  const warn = t.mock.method(console, 'warn', () => {});
  const stays = createStays();
  stays.keep(join(tmpdir(), 'no-such-folder', 'stays.log'));
  stays.begin('press');
  stays.end(true);
  assert.equal(warn.mock.callCount(), 1);
});

test('an engine that says nothing is named with a way on, in both languages', () => {
  assert.match(stayedText('silent', false), /Quit the app, open it/);
  assert.match(stayedText('silent', true), /thoát, mở lại ứng dụng/);
  // A reason without words of its own still says that nothing was lost.
  assert.match(stayedText('offer', false), /still open/);
});
