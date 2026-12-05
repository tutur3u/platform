import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('./page-loader', () => ({ loadMeetPage: vi.fn() }));

import {
  meetLoaderDeps,
  meetPageLoader,
  trackMeetPageLoads,
} from './page-loader-deps';

const routesDir = join(dirname(fileURLToPath(import.meta.url)), '../routes');

let untrack: (() => void) | undefined;

afterEach(() => {
  untrack?.();
  untrack = undefined;
});

function routerAt(pathname: string, search: Record<string, unknown> = {}) {
  return { state: { resolvedLocation: { pathname, search } } };
}

function shouldReload(
  cause: 'enter' | 'stay' | 'preload',
  pathname: string,
  search: Record<string, unknown> = {}
) {
  return meetPageLoader.shouldReload({
    cause,
    deps: meetLoaderDeps(search),
    location: { pathname },
  });
}

describe('Meet page reload decision', () => {
  it('keeps the committed match only for a same-page stay', () => {
    untrack = trackMeetPageLoads(routerAt('/r/abc', { settingsTab: 'mira' }));

    expect(shouldReload('stay', '/r/abc', { activitiesTab: 'games' })).toBe(
      false
    );
    expect(shouldReload('stay', '/r/abc', { page: '2' })).toBeUndefined();
    expect(shouldReload('stay', '/r/xyz')).toBeUndefined();
  });

  it('leaves entering and preloading a page to the router default', () => {
    untrack = trackMeetPageLoads(routerAt('/r/abc'));

    expect(shouldReload('enter', '/r/abc')).toBeUndefined();
    expect(shouldReload('preload', '/r/abc')).toBeUndefined();
  });

  it('falls back to the router default before any router is tracked', () => {
    expect(shouldReload('stay', '/r/abc')).toBeUndefined();
  });

  it('keeps the newest router tracked when an older one is disposed', () => {
    const disposeOld = trackMeetPageLoads(routerAt('/r/old'));
    untrack = trackMeetPageLoads(routerAt('/r/abc'));
    disposeOld();

    expect(shouldReload('stay', '/r/abc')).toBe(false);
    expect(shouldReload('stay', '/r/old')).toBeUndefined();
  });

  it('stops keeping the match once its router is disposed', () => {
    trackMeetPageLoads(routerAt('/r/abc'))();

    expect(shouldReload('stay', '/r/abc')).toBeUndefined();
  });
});

describe('meetLoaderDeps', () => {
  it('drops empty model params and serialises structured ones', () => {
    expect(
      meetLoaderDeps({ page: '', pageSize: null, search: undefined })
    ).toEqual({});
    expect(meetLoaderDeps({ search: ['a', 'b'], page: 3 })).toEqual({
      search: '["a","b"]',
      page: '3',
    });
    expect(meetLoaderDeps(undefined)).toEqual({});
  });
});

describe('Meet page routes', () => {
  // A deliberate source-text tripwire: route modules pull in the full app
  // providers, so this reads the files instead of importing them. A route that
  // drops these options remounts a live call into prejoin on any URL write,
  // because each load mints a fresh call token. Update the expected text if
  // the routes wire the same loader options another way.
  it.each(['$.tsx', 'index.tsx'])('%s uses the live-call loader', (file) => {
    const source = readFileSync(join(routesDir, file), 'utf8');
    for (const option of ['loaderDeps', 'shouldReload', 'load'])
      expect(source).toContain(
        `${option === 'load' ? 'loader' : option}: meetPageLoader.${option}`
      );
  });
});
