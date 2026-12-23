import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { APP_BASE_GLOBAL } from '@tuturuuu/start-bridge/app-url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import '../../start-bridge/app-base';
import { instrumentsUrl } from './api';

// Exercise the admitted source without building a workspace dependency here.
vi.mock(
  '@tuturuuu/internal-api/client',
  () => import('../../../../../packages/internal-api/src/client')
);

afterEach(() => {
  vi.unstubAllGlobals();
});

const folders = [
  __dirname,
  join(__dirname, '../../app/[locale]/(dashboard)/[wsId]/instruments'),
];
const sources = folders
  .flatMap((folder) =>
    readdirSync(folder, { recursive: true, encoding: 'utf8' }).map((file) =>
      join(folder, file)
    )
  )
  .filter((file) => /(?<!\.test)\.tsx?$/u.test(file))
  .map((file) => ({ file, text: readFileSync(file, 'utf8') }));

/** The addresses a pattern finds, with a value in each placeholder. */
const pathsOf = (pattern: RegExp) =>
  sources.flatMap(({ text }) =>
    [...text.matchAll(pattern)].map(([, , path]) =>
      path!.replace('${path}', '/coupons').replace(/\$\{.*?\}/gu, 'x')
    )
  );
const asked = pathsOf(/instrumentsUrl\(\s*wsId,\s*(['`])(.*?)\1/gsu);
/** The forms that add something share one request and name its address. */
const added = pathsOf(/useEntryForm\(\{[^}]*?path: (['`])(.*?)\1,/gsu);
const paths = [...asked, ...added];

describe('certificates API address', () => {
  it('is never written out in a certificates file', () => {
    expect(sources.length).toBeGreaterThan(10);
    // A relative import such as './api' is the only other use of the word.
    const plain = sources
      .filter(({ file }) => file !== join(__dirname, 'api.ts'))
      .filter(({ text }) => /(?<!\.)\/api\b/u.test(text))
      .map(({ file }) => file);
    expect(plain).toEqual([]);
  });

  it('starts every request of a certificates file', () => {
    const calls = sources.flatMap(
      ({ text }) => text.match(/\bfetch\(/gu) ?? []
    );
    const built = sources.flatMap(
      ({ text }) => text.match(/\bfetch\(\s*instrumentsUrl\(\s*wsId,/gu) ?? []
    );
    expect(built).toHaveLength(calls.length);
    // One of the calls is the request the forms share.
    expect(asked).toHaveLength(calls.length - 1);
    expect([...added].sort()).toEqual([
      'lots',
      'lots/x/coupons',
      'lots/x/dispose',
      'rate-tables',
    ]);
  });

  it.each(paths)('reaches Finance under both of its addresses: %s', (path) => {
    const own = `/api/v1/workspaces/ws-1/finance/instruments/${path}`;
    vi.stubGlobal('window', {});
    expect(instrumentsUrl('ws-1', path)).toBe(own);
    vi.stubGlobal(APP_BASE_GLOBAL, '/finance');
    expect(instrumentsUrl('ws-1', path)).toBe(`/finance${own}`);
  });
});
