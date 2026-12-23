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

/** Every address these pages ask for, with a value in each placeholder. */
const paths = sources.flatMap(({ text }) =>
  [...text.matchAll(/instrumentsUrl\(\s*wsId,\s*(['`])(.*?)\1/gsu)].map(
    ([, , path]) =>
      path!.replace('${path}', '/coupons').replace(/\$\{.*?\}/gu, 'x')
  )
);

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
    expect(paths).toHaveLength(calls.length);
  });

  it.each(paths)('reaches Finance under both of its addresses: %s', (path) => {
    const own = `/api/v1/workspaces/ws-1/finance/instruments/${path}`;
    vi.stubGlobal('window', {});
    expect(instrumentsUrl('ws-1', path)).toBe(own);
    vi.stubGlobal(APP_BASE_GLOBAL, '/finance');
    expect(instrumentsUrl('ws-1', path)).toBe(`/finance${own}`);
  });
});
