import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('next/cache', () => ({ cacheLife: vi.fn() }));

import published from '../../../../scripts/app-version/fixtures/desktop-release-1000041.json';
import { knownStatus } from './app-release-status';
import {
  getBetaReleaseStatuses,
  resolveBetaReleaseStatuses,
} from './app-release-status.server';

const RELEASES = 'https://github.com/tutur3u/platform/releases/download';
const API = 'https://api.github.com/repos/tutur3u/platform';

const doc = (platform: string, store: string, build: number) => ({
  schema: 1,
  platform,
  channel: 'beta',
  store,
  version: '0.27.27',
  build,
  label: `0.27.27 (build ${build})`,
  sha: 'a'.repeat(40),
  publishedAt: '2026-11-21T03:00:00Z',
});

function stubFetch(routes: Record<string, number | unknown>) {
  const calls: string[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      calls.push(url);
      const route = routes[url];
      if (route === undefined) return new Response('', { status: 404 });
      if (typeof route === 'number') return new Response('', { status: route });
      return Response.json(route);
    })
  );
  return calls;
}

afterEach(() => vi.unstubAllGlobals());

describe('beta status resolution', () => {
  it('uses pointers without listing anything else', async () => {
    const calls = stubFetch({
      [`${RELEASES}/app-release-status/ios.json`]: doc(
        'ios',
        'testflight',
        1000002
      ),
      [`${RELEASES}/app-release-status/android.json`]: doc(
        'android',
        'google-play-internal',
        1000001
      ),
      [`${RELEASES}/app-release-status/desktop.json`]: doc(
        'desktop',
        'github-release',
        1000000
      ),
    });
    const { statuses, definitive } = await resolveBetaReleaseStatuses();
    expect(definitive).toBe(true);
    expect(statuses.ios).toMatchObject({ build: 1000002 });
    expect(calls).toHaveLength(3);
  });

  it('falls back to the highest record by shard tag, however old the shard release', async () => {
    const calls = stubFetch({
      [`${RELEASES}/app-release-status/android.json`]: doc(
        'android',
        'google-play-internal',
        1000001
      ),
      [`${RELEASES}/app-release-status/desktop.json`]: doc(
        'desktop',
        'github-release',
        1000000
      ),
      [`${API}/git/matching-refs/tags/app-release-status-`]: [
        { ref: 'refs/tags/app-release-status' },
        { ref: 'refs/tags/app-release-status-ios-2000' },
        { ref: 'refs/tags/app-release-status-ios-2001' },
      ],
      // The newest shard exists but has no finished record yet.
      [`${API}/releases/tags/app-release-status-ios-2001`]: {
        tag_name: 'app-release-status-ios-2001',
        assets: [{ name: 'ios-1000500.json', state: 'starter' }],
      },
      [`${API}/releases/tags/app-release-status-ios-2000`]: {
        tag_name: 'app-release-status-ios-2000',
        assets: [
          { name: 'ios-1000003.json', state: 'uploaded' },
          { name: 'ios-1000004.json', state: 'uploaded' },
        ],
      },
      [`${RELEASES}/app-release-status-ios-2000/ios-1000004.json`]: doc(
        'ios',
        'testflight',
        1000004
      ),
    });
    const { statuses, definitive } = await resolveBetaReleaseStatuses();
    expect(definitive).toBe(true);
    expect(statuses.ios).toMatchObject({ build: 1000004 });
    expect(calls.some((url) => url.includes('/releases?'))).toBe(false);
  });

  it('takes no macOS proof from an immutable desktop record', async () => {
    const tag = published.tag_name;
    const document = {
      ...doc('desktop', 'github-release', 1000041),
      version: '0.27.59',
      desktopRelease: published,
      desktopReleases: [],
    };
    const shard = 'app-release-status-desktop-2000';
    stubFetch({
      [`${API}/git/matching-refs/tags/app-release-status-`]: [
        { ref: `refs/tags/${shard}` },
      ],
      [`${API}/releases/tags/${shard}`]: {
        tag_name: shard,
        assets: [{ name: 'desktop-1000041.json', state: 'uploaded' }],
      },
      [`${RELEASES}/${shard}/desktop-1000041.json`]: document,
    });
    const { statuses } = await resolveBetaReleaseStatuses();
    const desktop = knownStatus(statuses.desktop);
    expect(desktop).toMatchObject({
      build: 1000041,
      desktopComplete: false,
      macos: { state: 'unknown' },
    });
    expect(desktop?.desktopRelease).toBeUndefined();

    stubFetch({ [`${RELEASES}/app-release-status/desktop.json`]: document });
    const pointer = (await resolveBetaReleaseStatuses()).statuses.desktop;
    expect(pointer).toMatchObject({ macos: { state: 'offered', tag } });
  });

  it('reports unavailable only after a completed lookup finds nothing', async () => {
    stubFetch({ [`${API}/git/matching-refs/tags/app-release-status-`]: [] });
    const { statuses, definitive } = await resolveBetaReleaseStatuses();
    expect(definitive).toBe(true);
    expect(statuses).toEqual({ ios: null, android: null, desktop: null });
  });

  it.each([403, 429, 500])(
    'does not treat a %i tag listing as an empty catalog',
    async (status) => {
      stubFetch({
        [`${API}/git/matching-refs/tags/app-release-status-`]: status,
      });
      const { statuses, definitive } = await resolveBetaReleaseStatuses();
      expect(definitive).toBe(false);
      expect(statuses.ios).toBe('unknown');
    }
  );

  it('marks a failed pointer read as transient', async () => {
    stubFetch({
      [`${RELEASES}/app-release-status/ios.json`]: 503,
      [`${API}/git/matching-refs/tags/app-release-status-`]: [],
    });
    const { statuses, definitive } = await resolveBetaReleaseStatuses();
    expect(definitive).toBe(false);
    expect(statuses).toEqual({ ios: 'unknown', android: null, desktop: null });
  });

  it('does not accept a record whose content disagrees with its file name', async () => {
    stubFetch({
      [`${API}/git/matching-refs/tags/app-release-status-`]: [
        { ref: 'refs/tags/app-release-status-ios-2000' },
      ],
      [`${API}/releases/tags/app-release-status-ios-2000`]: {
        tag_name: 'app-release-status-ios-2000',
        assets: [{ name: 'ios-1000004.json', state: 'uploaded' }],
      },
      [`${RELEASES}/app-release-status-ios-2000/ios-1000004.json`]: doc(
        'ios',
        'testflight',
        1000009
      ),
    });
    const { statuses, definitive } = await resolveBetaReleaseStatuses();
    expect(statuses.ios).toBe('unknown');
    expect(definitive).toBe(false);
  });
});

const IOS = `${RELEASES}/app-release-status/ios.json`;
const TAGS = `${API}/git/matching-refs/tags/app-release-status-`;
const ios = doc('ios', 'testflight', 1000002);

describe('failed status reads', () => {
  it.each([
    ['a refused read', () => new Response('', { status: 503 })],
    ['a network error', () => Promise.reject(new TypeError('offline'))],
    ['an unreadable answer', () => new Response('<html>')],
  ])('tries once more after %s', async (_label, fail) => {
    const calls = stubFetch({ [IOS]: ios, [TAGS]: [] });
    vi.mocked(fetch).mockImplementationOnce(async (url) => {
      expect(url).toBe(IOS);
      calls.push(IOS);
      return fail();
    });
    const { statuses, definitive } = await resolveBetaReleaseStatuses();
    expect(definitive).toBe(true);
    expect(statuses.ios).toMatchObject({ build: 1000002 });
    expect(calls.filter((url) => url === IOS)).toHaveLength(2);
  });

  it('tries no file more than twice, and a missing file only once', async () => {
    const calls = stubFetch({ [IOS]: 503, [TAGS]: 500 });
    await resolveBetaReleaseStatuses();
    const count = (url: string) => calls.filter((call) => call === url).length;
    expect(count(IOS)).toBe(2);
    expect(count(TAGS)).toBe(2);
    expect(count(`${RELEASES}/app-release-status/android.json`)).toBe(1);
  });

  it.each([403, 429])(
    'does not repeat a read refused with %i',
    async (status) => {
      const calls = stubFetch({ [IOS]: status, [TAGS]: status });
      const { statuses } = await resolveBetaReleaseStatuses();
      expect(statuses.ios).toBe('unknown');
      expect(calls.filter((url) => url === IOS)).toHaveLength(1);
      expect(calls.filter((url) => url === TAGS)).toHaveLength(1);
    }
  );

  it.each([
    ['status file', { [IOS]: { schema: 1 }, [TAGS]: [] }],
    ['tag list', { [TAGS]: { message: 'try later' } }],
  ])('does not read an invalid %s as "no beta"', async (_label, routes) => {
    stubFetch(routes);
    const { statuses, definitive } = await resolveBetaReleaseStatuses();
    expect(definitive).toBe(false);
    expect(statuses.ios).toBe('unknown');
  });

  it('starts no second try once the time limit has passed', async () => {
    const timeout = vi
      .spyOn(AbortSignal, 'timeout')
      .mockImplementation(() => AbortSignal.abort());
    const calls = stubFetch({ [IOS]: 503, [TAGS]: 503 });
    await resolveBetaReleaseStatuses();
    timeout.mockRestore();
    expect(calls.filter((url) => url === IOS)).toHaveLength(1);
  });

  it('names itself, which the GitHub API requires', async () => {
    stubFetch({ [TAGS]: [] });
    await resolveBetaReleaseStatuses();
    for (const [, init] of vi.mocked(fetch).mock.calls)
      expect(init?.headers).toHaveProperty('User-Agent');
  });
});

describe('the last status read', () => {
  const START = 1_800_000_000_000;
  const HOUR = 60 * 60 * 1000;
  const failing = { [IOS]: 503, [TAGS]: 503 };

  beforeEach(async () => {
    // A completed lookup without a beta forgets what earlier tests read.
    stubFetch({ [TAGS]: [] });
    await getBetaReleaseStatuses();
    vi.spyOn(Date, 'now').mockReturnValue(START);
  });
  afterEach(() => vi.restoreAllMocks());

  it('stays in use for an hour while newer reads fail', async () => {
    stubFetch(failing);
    expect((await getBetaReleaseStatuses()).ios).toBe('unknown');

    stubFetch({ [IOS]: ios, [TAGS]: [] });
    await getBetaReleaseStatuses();
    stubFetch(failing);
    vi.mocked(Date.now).mockReturnValue(START + HOUR - 1);
    expect((await getBetaReleaseStatuses()).ios).toMatchObject({
      build: 1000002,
    });
    // Using it again does not make it last longer.
    vi.mocked(Date.now).mockReturnValue(START + HOUR);
    expect((await getBetaReleaseStatuses()).ios).toBe('unknown');
  });

  it('is not kept for desktop, whose packages can be withdrawn', async () => {
    const DESKTOP = `${RELEASES}/app-release-status/desktop.json`;
    const desktop = doc('desktop', 'github-release', 1000000);
    stubFetch({ [DESKTOP]: desktop, [TAGS]: [] });
    expect((await getBetaReleaseStatuses()).desktop).toMatchObject({
      build: 1000000,
    });
    stubFetch({ [DESKTOP]: 503, [TAGS]: 503 });
    expect((await getBetaReleaseStatuses()).desktop).toBe('unknown');
  });

  it('gives way to a completed lookup that finds no beta', async () => {
    stubFetch({ [IOS]: ios, [TAGS]: [] });
    await getBetaReleaseStatuses();
    stubFetch({ [TAGS]: [] });
    expect((await getBetaReleaseStatuses()).ios).toBeNull();
    stubFetch(failing);
    expect((await getBetaReleaseStatuses()).ios).toBe('unknown');
  });
});
