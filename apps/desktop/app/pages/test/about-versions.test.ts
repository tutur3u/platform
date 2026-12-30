import { expect, test } from 'bun:test';
import type { AppFacts } from '../../src/shared/settings';
import { factLines, versionInfo } from '../src/ui/app/settings/fact-lines';
import { en, vi } from '../src/ui/app/texts/frame';
import type { MessageKey } from '../src/ui/i18n/en';

const facts: AppFacts = {
  name: 'Tuturuuu (Canary)',
  version: '1.0.1',
  channel: 'canary',
  build: 27,
  time: '2026-12-25T11:00:00Z',
  commit: '1234567890abcdef1234567890abcdef12345678',
  system: 'macOS 26.0 (arm64)',
  engine: '0.7.1',
  runtime: {
    electron: '45.8.2',
    chrome: '154.0.9.2',
    chromium: '154.0.9.2',
    node: '24.8.0',
    v8: '15.6.75.113-electron.c7ba4130c1049e77',
  },
  hasLumen: false,
  hasEngine: true,
  models: true,
  signedIn: true,
  isHere: true,
  apps: ['notes'],
  updates: {
    update: {
      is: 'ready',
      current: '1.0.1',
      available: '1.0.2',
      progress: null,
      failed: null,
      why: null,
      canRetry: false,
      checkedAt: 987654321,
      auto: true,
      when: 'idle',
      modes: ['idle'],
      enrollment: null,
    },
    channels: {
      current: 'canary',
      choices: ['stable', 'nightly', 'canary'],
      ready: [],
      canOpen: false,
      opening: null,
    },
  },
};

const words = (language: 'en' | 'vi') => (key: MessageKey) =>
  (language === 'vi' ? vi : en)[key as keyof typeof en];

test('both languages show one release, UTC build, runtime and desktop tools', () => {
  for (const language of ['en', 'vi'] as const) {
    const t = words(language);
    const info = versionInfo(facts, t, language, '1.3.9');
    expect(info.overview.slice(0, 4).map(([, value]) => value)).toEqual([
      '1.0.1',
      'Canary',
      '27',
      '1234567890ab',
    ]);
    expect(info.copy).toContain('UTC');
    if (language === 'en') {
      expect(info.copy).toContain('25 Dec 2026');
      expect(info.copy).toContain('11:00:00 UTC');
    }
    expect(info.copy.split('0.7.1')).toHaveLength(2);
    expect(info.copy.split('1.0.1')).toHaveLength(2);
    expect(info.copy.split('154.0.9.2')).toHaveLength(2);
    expect(info.runtime.map(([, value]) => value)).toEqual([
      '45.8.2',
      '154.0.9.2',
      '24.8.0',
      '15.6.75.113-electron.c7ba4130c1049e77',
      'macOS 26.0 (arm64)',
      '0.7.1',
    ]);
    expect(info.tools).toEqual([['Bun', '1.3.9']]);
    expect(info.copy).not.toContain('Vite');
    expect(info.copy).not.toMatch(/987654321|ready|notes|signedIn|isHere/);
    for (const [key, value] of info.lines)
      expect(info.copy).toContain(`${key}: ${value}`);
  }
});

test('different browsers stay separate and a stale engine is hidden', () => {
  const other = {
    ...facts,
    hasLumen: true,
    hasEngine: false,
    runtime: { ...facts.runtime, chromium: '153.1.2.3' },
  };
  const lines = factLines(other, words('en'), 'en');
  expect(lines).toContainEqual(['Chrome', '154.0.9.2']);
  expect(lines).toContainEqual(['Chromium', '153.1.2.3']);
  expect(lines.flat()).not.toContain('0.7.1');
  const { copy } = versionInfo(other, words('en'), 'en');
  expect(copy).not.toContain('0.7.1');
  expect(copy).not.toContain(en['appAbout.engine']);
});

test('an unknown channel and missing runtime cannot add untrusted text', () => {
  const partial = { ...facts, channel: '__proto__', runtime: undefined };
  const info = versionInfo(partial as unknown as AppFacts, words('en'), 'en');
  expect(info.overview[1]?.[1]).toBe('Unavailable');
  expect(info.runtime[0]).toEqual(['Electron', 'Unavailable']);
  expect(info.copy).not.toContain('__proto__');
});

test('copy rejects ranges, arbitrary text, paths, dates and extra fields', () => {
  const bad = {
    ...facts,
    name: 'person@example.org',
    version: '1.0.1 (1.0.1)',
    time: '2026-02-30T11:00:00Z',
    build: Number.MAX_SAFE_INTEGER + 1,
    commit: 'b'.repeat(41),
    engine: '^0.7.1',
    system: 'macOS 26.0 /Users/example',
    runtime: {
      ...facts.runtime,
      electron: '45.8.2\nworkspace',
      chrome: '~/Chrome',
      chromium: null,
      v8: '1.0.0-' + 'a'.repeat(5000),
    },
    token: 'private',
  };
  const info = versionInfo(bad, words('en'), 'en', null);
  expect(info.copy).not.toMatch(
    /@|private|workspace|Users|~|\.\.\.|\^|1\.0\.1|bbbb|2026|45\.8|aaaa/
  );
  expect(info.copy.length).toBeLessThan(512);
  expect(info.tools).toEqual([['Bun', 'Unavailable']]);
  expect(info.copy).not.toContain('Vite');
  expect(info.overview.map(([, value]) => value)).toEqual([
    'Unavailable',
    'Canary',
    'Unavailable',
    'Unavailable',
    'Unavailable',
  ]);
});

test('only V8 may end in the hash of Electron, and in nothing else', () => {
  const read = (runtime: Partial<typeof facts.runtime>) => {
    const changed = { ...facts, runtime: { ...facts.runtime, ...runtime } };
    return versionInfo(changed, words('en'), 'en', '1.3.9');
  };
  const real = '15.6.75.113-electron.c7ba4130c1049e77';
  for (const v8 of [real, '15.6.75.113', '15.6.75.113-electron.0']) {
    const info = read({ v8 });
    expect(info.runtime).toContainEqual(['V8', v8]);
    expect(info.copy.split('\n')).toContain(`V8: ${v8}`);
  }
  for (const v8 of [
    '15.6.75.113-electron.',
    '15.6.75.113-electron.C7BA4130',
    '15.6.75.113-electron.private',
    '15.6.75.113-electron.c7ba/Users/example',
    '15.6.75.113-electron.c7ba 4130',
    `${real}\n`,
    `${real}.c7ba`,
    '15.6.75.113-other.c7ba4130',
    `15.6.75.113-electron.${'a'.repeat(41)}`,
  ]) {
    const info = read({ v8 });
    expect(info.runtime).toContainEqual(['V8', 'Unavailable']);
    expect(info.copy).not.toContain('15.6.75.113');
  }
  const others = read({ electron: real, chrome: real, node: real });
  expect(others.copy.split(real)).toHaveLength(2);
});

test('a small build between two whole ones keeps its number', () => {
  const shown = (build: number) =>
    versionInfo({ ...facts, build }, words('en'), 'en').overview[2]?.[1];
  expect(shown(18.1)).toBe('18.1');
  for (const other of [18.12, 0, -1, Number.NaN, Number.POSITIVE_INFINITY])
    expect(shown(other)).toBe('Unavailable');
});
