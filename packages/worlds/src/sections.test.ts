import { deepStrictEqual, strictEqual } from 'node:assert';
import { describe, it } from 'node:test';
import {
  WORLDS_BASE_PATH,
  WORLDS_LEGACY_SECTION_REDIRECTS,
  WORLDS_SECTIONS,
  isOffApexPublishedWorldHost,
  resolveCanonicalWorldsPath,
} from './sections.ts';
import { resolveCanonicalWorldsPath as fromRuntime } from './runtime.ts';

describe('Worlds sections', () => {
  it('publishes the section vocabulary and the hive to labs redirect', () => {
    deepStrictEqual(WORLDS_SECTIONS, ['explore', 'mind', 'labs', 'studio']);
    deepStrictEqual(WORLDS_LEGACY_SECTION_REDIRECTS, { hive: 'labs' });
    strictEqual(WORLDS_BASE_PATH, '/worlds');
  });

  it('keeps canonical section paths and rewrites hive onto labs', () => {
    const cases: Array<[string, string]> = [
      ['/worlds', '/worlds'],
      ['/worlds/explore', '/worlds/explore'],
      ['/worlds/mind', '/worlds/mind'],
      [
        '/worlds/mind/11111111-1111-4111-8111-111111111111/boards/board_1',
        '/worlds/mind/11111111-1111-4111-8111-111111111111/boards/board_1',
      ],
      ['/worlds/labs', '/worlds/labs'],
      ['/worlds/labs/lab/results', '/worlds/labs/lab/results'],
      ['/worlds/studio', '/worlds/studio'],
      ['/worlds/hive', '/worlds/labs'],
      ['/worlds/hive/lab/results', '/worlds/labs/lab/results'],
    ];
    for (const [input, expected] of cases) {
      strictEqual(resolveCanonicalWorldsPath(input), expected, input);
    }
    strictEqual(fromRuntime('/worlds/hive/server'), '/worlds/labs/server');
  });

  it('rejects traversal, protocol-relative paths, and paths outside Worlds', () => {
    for (const input of [
      '',
      '/login',
      '/worldsfoo',
      '//worlds/labs',
      '//evil.example/worlds',
      '/worlds//labs',
      '/worlds/./labs',
      '/worlds/labs/.',
      '/worlds/hive/../labs',
      '/worlds/labs/..',
      '/worlds/labs\\admin',
      '/worlds/labs/foo..bar',
      '/worlds/explore?next=/admin',
      '/worlds/labs#fragment',
      '/worlds/hive/%2e%2e',
      '/worlds/labs/%2fadmin',
      '/worlds/labs/%5cadmin',
      '/worlds/mind/%00',
      '/worlds/unknown',
      '/worlds/Hive',
      '/worlds/labs/',
      'https://tuturuuu.com/worlds/labs',
      '/worlds/labs\nadmin',
      '/worlds/labs/./hidden',
      '/worlds/labs/foo.bar',
    ]) {
      strictEqual(resolveCanonicalWorldsPath(input), null, input);
    }
  });
});

describe('off-apex published world hosts', () => {
  it('accepts one worlds label and a valid custom domain', () => {
    for (const hostname of [
      'hall.worlds.tuturuuu.com',
      'Hall.Worlds.Tuturuuu.COM.',
      'my-world.worlds.tuturuuu.com',
      'example.com',
      'EXAMPLE.COM.',
      'www.example.org',
      'xn--bcher-kva.example',
    ]) {
      strictEqual(isOffApexPublishedWorldHost(hostname), true, hostname);
    }
  });

  it('rejects the apex, platform hosts, internal names, and IP literals', () => {
    for (const hostname of [
      '',
      'tuturuuu.com',
      'www.tuturuuu.com',
      'www.tuturuuu.com.',
      'worlds.tuturuuu.com',
      'hive.tuturuuu.com',
      'a.b.worlds.tuturuuu.com',
      'localhost',
      'app.localhost',
      'lab.internal',
      'internal',
      '127.0.0.1',
      '8.8.8.8',
      '::1',
      '[::1]',
      'example.com:443',
      'user@example.com',
      '*.example.com',
      'example',
      '-bad.example',
      'example.com/path',
      'hall.worlds.tuturuuu.com:443',
    ]) {
      strictEqual(isOffApexPublishedWorldHost(hostname), false, hostname);
    }
  });
});
