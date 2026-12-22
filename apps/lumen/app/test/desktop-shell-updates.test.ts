import { expect, test } from 'bun:test';
import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const { project, readStatus } = require('../desktop/updates.cjs');
const sample = { label: 'synthetic', state: 'build', revision: '2e80601a',
  last_good: null, updated_at_utc: '2026-12-20T08:00:00Z' };

test('status projection has no arbitrary labels, paths, error detail or activation authority', () => {
  expect(project(sample)).toEqual({ phase: 'build', revision: '2e80601a',
    lastGood: null, updatedAt: sample.updated_at_utc, compatibility: 'unknown' });
  for (const change of [{ state: 'install' }, { error: 'private detail' }, { revision: '../pin' },
    { updated_at_utc: 'invalid' }, { last_good: '/private' }]) {
    expect(project({ ...sample, ...change })).toBeNull();
  }
});

test('an absent or linked report cannot stand in for either channel', () => {
  const home = mkdtempSync(join(tmpdir(), 'desktop-shell-'));
  try {
    const state = join(home, 'state');
    mkdirSync(state);
    writeFileSync(join(state, 'status.json'), JSON.stringify(sample));
    expect(readStatus(home, 'nightly').phase).toBe('build');
    expect(readStatus(home, 'stable')).toBeNull();
    symlinkSync('status.json', join(state, 'stable.json'));
    expect(readStatus(home, 'stable')).toBeNull();
  } finally { rmSync(home, { recursive: true, force: true }); }
});
