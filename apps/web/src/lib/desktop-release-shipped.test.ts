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
import type { DesktopRelease } from './desktop-downloads';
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
  NEWER,
  platforms,
  release,
  stubFetch,
  stubStoredCache,
} from './desktop-release-test-fixtures';

const HOUR = 60 * 60 * 1000;
const LATER = 'desktop-v0.27.60-1000042';
const shippedOnly = ['linux', 'windows'];
const all = ['linux', 'macos', 'windows'];
const tags = (value: DesktopRelease | null) =>
  Object.fromEntries(
    (value?.downloads ?? []).map(({ platform, tag }) => [platform, tag])
  );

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

  it('stay out where a complete saved copy leaves a platform out', async () => {
    stubFetch({ [`${api}?per_page=100`]: [release(NEWER, ['linux'])] });
    await getDesktopRelease();
    stubFetch({});
    for (const read of [getSavedDesktopRelease, getDesktopRelease])
      expect(tags(await read())).toEqual({ linux: NEWER });
  });

  it('stay out when it is known that nothing is offered', async () => {
    stubFetch({ [`${api}?per_page=100`]: [] });
    await getDesktopRelease();
    stubFetch({});
    for (const read of [getSavedDesktopRelease, getDesktopRelease])
      expect(await read()).toBeNull();
  });

  it('stay out after a full status left a platform out', async () => {
    const { desktopRelease } = parseReleaseStatus('desktop', {
      ...shipped,
      desktopRelease: release(NEWER, ['linux']),
      desktopReleases: [],
    })!;
    // The feed names a later release that cannot be read, so sources failed.
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) =>
        url === `${base}.atom`
          ? new Response(
              `<feed><entry><link rel="alternate" href="${base}/tag/${LATER}"/></entry></feed>`
            )
          : new Response(null, { status: 503 })
      )
    );
    const read = ['0.27.59', 1000041, desktopRelease, true, true] as const;
    expect(tags(await getDesktopRelease(...read))).toEqual({ linux: NEWER });
    // The next visitor's status cannot be read.
    stubFetch({});
    for (const next of [getSavedDesktopRelease, getDesktopRelease])
      expect(tags(await next())).toEqual({ linux: NEWER });
  });

  it('fill the platforms that an incomplete saved copy lacks', async () => {
    const { desktopRelease } = parseReleaseStatus('desktop', {
      ...shipped,
      desktopRelease: release(NEWER, ['linux']),
      desktopReleases: undefined,
    })!;
    const both = { linux: NEWER, windows: BROKEN };
    const read = ['0.27.59', 1000041, desktopRelease] as const;
    expect(tags(await getDesktopRelease(...read))).toEqual(both);
    // The saved copy itself holds only what the status named.
    const saved = await readCachedDesktopRelease();
    expect(saved?.incomplete).toBe(true);
    expect(tags(saved!.release)).toEqual({ linux: NEWER });
    for (const next of [getSavedDesktopRelease, getDesktopRelease])
      expect(tags(await next())).toEqual(both);
  });

  it('remain when the saved copy expires during an outage', async () => {
    const now = vi.spyOn(Date, 'now').mockReturnValue(50_000);
    stubFetch({ [`${api}?per_page=100`]: [release(NEWER, ['linux'])] });
    await getDesktopRelease();
    // The saved copy is still valid when it is read, and expired at the end.
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (url.includes('/expanded_assets/'))
          now.mockReturnValue(50_000 + HOUR);
        return new Response(null, { status: 503 });
      })
    );
    expect(tags(await getDesktopRelease())).toEqual({
      linux: BROKEN,
      windows: BROKEN,
    });
  });

  it('are not used when GitHub answers', async () => {
    stubFetch({ [`${api}?per_page=100`]: [] });
    expect(await getDesktopRelease()).toBeNull();
  });

  it('never offer what a readable status leaves out', async () => {
    const read = ['0.27.59', 1000041, undefined, true, true] as const;
    expect(await getDesktopRelease(...read)).toBeNull();
    expect(await getSavedDesktopRelease(...read)).toBeNull();
  });

  it('fill a gap in a status that does not list every platform', async () => {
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
