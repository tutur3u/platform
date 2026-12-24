import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('next/cache', () => ({ cacheLife: vi.fn() }));
vi.mock('@/data/desktop-release-status.json', async () => {
  const { BROKEN, marker, NEWER, release } =
    await import('./desktop-release-test-fixtures');
  return {
    default: {
      schema: 1,
      platform: 'desktop',
      channel: 'beta',
      store: 'github-release',
      version: '0.27.59',
      build: 1000041,
      desktopRelease: release(NEWER, ['macos'], marker(NEWER)),
      desktopReleases: [release(BROKEN, ['windows', 'linux'])],
    },
  };
});

import shipped from '@/data/desktop-release-status.json';
import { parseReleaseStatus } from './app-release-status';
import {
  getDesktopRelease,
  getSavedDesktopRelease,
} from './desktop-downloads.server';
import { readCachedDesktopRelease } from './desktop-release-cache.server';
import { readShippedDesktopRelease } from './desktop-release-shipped';
import {
  api,
  BROKEN,
  base,
  platforms,
  release,
  stubFetch,
  stubStoredCache,
} from './desktop-release-test-fixtures';

const HOUR = 60 * 60 * 1000;
const shippedOnly = ['linux', 'windows'];
const all = ['linux', 'macos', 'windows'];

beforeEach(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  stubStoredCache();
  stubFetch({});
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('the desktop packages that ship with the website', () => {
  it('fill the page when GitHub refuses and nothing was saved', async () => {
    expect(platforms(await getDesktopRelease())).toEqual(shippedOnly);
    // They are not saved as if GitHub had just named them.
    expect(await readCachedDesktopRelease()).toBeNull();
  });

  it('are offered without asking GitHub when an answer is late', async () => {
    expect(platforms(await getSavedDesktopRelease())).toEqual(shippedOnly);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('are offered when the saved copy hangs too', async () => {
    vi.stubGlobal('caches', { open: () => new Promise(() => undefined) });
    expect(platforms(await getSavedDesktopRelease())).toEqual(shippedOnly);
  });

  it('give way to a copy that was saved later', async () => {
    stubFetch({ [`${api}?per_page=100`]: [release(BROKEN, ['linux'])] });
    await getDesktopRelease();
    stubFetch({});
    expect(platforms(await getDesktopRelease())).toEqual(['linux']);
    expect(platforms(await getSavedDesktopRelease())).toEqual(['linux']);
  });

  it('are not used when GitHub answers', async () => {
    stubFetch({ [`${api}?per_page=100`]: [] });
    expect(await getDesktopRelease()).toBeNull();
  });

  it('never offer what a readable status leaves out', async () => {
    const read = ['0.27.59', 1000041, undefined, true, true] as const;
    expect(await getDesktopRelease(...read)).toBeNull();
    expect(await getSavedDesktopRelease(...read)).toBeNull();
    // A list that is not full still decides about macOS.
    const partial = ['0.27.59', 1000041, undefined, false, true] as const;
    expect(platforms(await getDesktopRelease(...partial))).toEqual(shippedOnly);
    expect(platforms(await getSavedDesktopRelease(...partial))).toEqual(
      shippedOnly
    );
  });

  it('leave out a release that GitHub reports as deleted', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async (url: string) =>
          new Response(null, {
            status: url === `${base}/expanded_assets/${BROKEN}` ? 404 : 503,
          })
      )
    );
    expect(await getDesktopRelease()).toBeNull();
  });

  it('leave macOS to a current status or a recent saved copy', async () => {
    expect(readShippedDesktopRelease()?.tag).toBe(BROKEN);
    const { desktopRelease } = parseReleaseStatus('desktop', shipped)!;
    const read = ['0.27.59', 1000041, desktopRelease, true, true] as const;
    expect(platforms(await getSavedDesktopRelease(...read))).toEqual(all);

    const now = vi.spyOn(Date, 'now').mockReturnValue(50_000);
    await getDesktopRelease(...read);
    now.mockReturnValue(50_000 + HOUR - 1);
    expect(platforms(await getSavedDesktopRelease())).toEqual(all);
    now.mockReturnValue(50_000 + HOUR);
    expect(platforms(await getSavedDesktopRelease())).toEqual(shippedOnly);
  });

  it('are absent when the copy is not a status', () => {
    expect(readShippedDesktopRelease({})).toBeNull();
  });
});

it('ships a copy with Windows and Linux packages', async () => {
  const { default: committed } = await vi.importActual<{ default: unknown }>(
    '@/data/desktop-release-status.json'
  );
  expect(platforms(readShippedDesktopRelease(committed))).toEqual(shippedOnly);
});
