import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
// These tests cover GitHub and the saved copy; the copy that ships with the
// website is covered in desktop-release-shipped.test.ts.
vi.mock('./desktop-release-shipped', () => ({
  readShippedDesktopRelease: () => null,
}));
vi.mock('next/cache', () => ({ cacheLife: vi.fn() }));

import { asRecordedStatus, parseReleaseStatus } from './app-release-status';
import { getDesktopRelease } from './desktop-downloads.server';
import { readCachedDesktopRelease } from './desktop-release-cache.server';
import {
  BROKEN,
  NEWER,
  OLDER,
  base,
  api,
  marker,
  release,
  platforms,
  stubStoredCache,
  stubFetch,
} from './desktop-release-test-fixtures';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('a status that lists every platform', () => {
  const listing = (body: string, others: unknown[] = []) =>
    parseReleaseStatus('desktop', {
      schema: 1,
      platform: 'desktop',
      channel: 'beta',
      store: 'github-release',
      version: '0.27.59',
      build: 1000041,
      desktopRelease: release(NEWER, ['macos'], body),
      desktopReleases: others,
    });
  const read = (value: ReturnType<typeof listing>) =>
    getDesktopRelease(
      value?.version,
      value?.build,
      value?.desktopRelease,
      value?.desktopComplete,
      value?.macosListed
    );

  it('withdraws a cached disk image that lost its proof', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    stubStoredCache();
    stubFetch({});
    expect(platforms(await read(listing(marker(NEWER))))).toEqual(['macos']);
    expect(platforms((await readCachedDesktopRelease())!.release)).toEqual([
      'macos',
    ]);

    expect(listing('')?.desktopComplete).toBe(true);
    expect(await read(listing(''))).toBeNull();
    // Only the public feed is asked whether a newer release exists.
    expect(
      vi.mocked(fetch).mock.calls.filter(([url]) => url !== `${base}.atom`)
    ).toEqual([]);
    // The saved copy records that nothing is offered.
    expect(await readCachedDesktopRelease()).toMatchObject({
      incomplete: false,
      release: null,
    });
  });

  it('does not let a broken list entry bring it back', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const ambiguous = `${marker(NEWER)}\n${marker(NEWER)} trailing`;
    const partial = listing(ambiguous, [release(BROKEN, ['windows']), null]);
    expect(partial?.desktopComplete).toBe(false);
    // The REST catalog answers without it, or cannot be read at all.
    for (const catalog of [
      { [`${api}?per_page=100`]: [release(NEWER, ['macos'], ambiguous)] },
      {},
    ]) {
      stubStoredCache();
      stubFetch({});
      await read(listing(marker(NEWER), [release(BROKEN, ['linux'])]));
      stubFetch(catalog);
      expect(platforms(await read(partial))).not.toContain('macos');
      expect(
        platforms((await readCachedDesktopRelease())?.release ?? null)
      ).not.toContain('macos');
    }
    // A trimmed entry still offers the other saved platforms.
    expect(platforms(await read(partial))).toEqual(['linux', 'windows']);
  });

  it('holds it when a macOS-only status is all that can be read', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const ambiguous = `${marker(NEWER)}\n${marker(NEWER)} trailing`;
    for (const body of [ambiguous, '']) {
      for (const saved of [[], [release(BROKEN, ['linux'])]]) {
        stubStoredCache();
        stubFetch({});
        await read(listing(marker(NEWER), saved));
        const alone = parseReleaseStatus('desktop', {
          schema: 1,
          platform: 'desktop',
          channel: 'beta',
          store: 'github-release',
          version: '0.27.59',
          build: 1000041,
          desktopRelease: release(NEWER, ['macos'], body),
        });
        expect(alone?.desktopRelease).toBeUndefined();
        expect(platforms(await read(alone)) ?? []).toEqual(
          saved.length ? ['linux'] : []
        );
        expect(
          platforms((await readCachedDesktopRelease())?.release ?? null) ?? []
        ).not.toContain('macos');

        // Other apps are told to look elsewhere, as the page itself does.
        expect(alone?.macos).toEqual({ state: 'unknown' });
        stubFetch({
          [`${api}?per_page=100`]: [release(NEWER, ['macos'], marker(NEWER))],
        });
        expect(platforms(await read(alone))).toContain('macos');
      }
    }
  });

  it('prefers the older proven build the status offers', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const LATER = 'desktop-v0.27.60-1000042';
    const status = (body: string, others: unknown[]) =>
      parseReleaseStatus('desktop', {
        schema: 1,
        platform: 'desktop',
        channel: 'beta',
        store: 'github-release',
        version: '0.27.60',
        build: 1000042,
        desktopRelease: release(LATER, ['macos'], body),
        desktopReleases: others,
      });
    stubStoredCache();
    stubFetch({});
    await read(status(marker(LATER), []));
    const proven = release(NEWER, ['macos'], marker(NEWER));
    const partial = status('', [proven, null]);
    expect(partial?.macos).toMatchObject({ state: 'offered', tag: NEWER });
    expect((await read(partial))?.downloads.map(({ tag }) => tag)).toEqual([
      NEWER,
    ]);
  });

  it('holds a saved build the status names but cannot describe', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const twice = `${marker(NEWER)}\n${marker(NEWER)}`;
    for (const patch of [{ size: 0 }, { state: 'starter' }, { digest: null }]) {
      stubStoredCache();
      stubFetch({});
      await read(listing(marker(NEWER)));
      const broken = release(NEWER, ['macos'], twice);
      Object.assign(broken.assets[0]!, patch);
      const status = parseReleaseStatus('desktop', {
        schema: 1,
        platform: 'desktop',
        channel: 'beta',
        store: 'github-release',
        version: '0.27.59',
        build: 1000041,
        desktopRelease: broken,
        desktopReleases: [release(BROKEN, ['windows'])],
      });
      expect(platforms(await read(status))).toEqual(['windows']);
    }
  });

  it('drops only the packages of a release that is gone', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    stubStoredCache();
    stubFetch({});
    await read(listing(marker(NEWER), [release(BROKEN, ['windows'])]));
    const { expiresAt } = (await readCachedDesktopRelease())!;
    vi.mocked(fetch).mockImplementation(
      async (url) =>
        new Response(null, {
          status: url === `${base}/expanded_assets/${NEWER}` ? 404 : 503,
        })
    );
    const record = asRecordedStatus(listing(marker(NEWER))!);
    expect(platforms(await read(record))).toEqual(['windows']);
    const saved = await readCachedDesktopRelease();
    expect(platforms(saved!.release)).toEqual(['windows']);
    expect(saved!.expiresAt).toBe(expiresAt);
  });

  it('never restores a release GitHub says is gone', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const feed = `<feed><entry><link rel="alternate" href="${base}/tag/${NEWER}"/></entry></feed>`;
    const answer = (routes: Record<string, () => Response>) =>
      vi.stubGlobal(
        'fetch',
        vi.fn(
          async (url: string) =>
            routes[url]?.() ?? new Response(null, { status: 503 })
        )
      );
    const older = parseReleaseStatus('desktop', {
      schema: 1,
      platform: 'desktop',
      channel: 'beta',
      store: 'github-release',
      version: '0.27.58',
      build: 1000040,
      desktopRelease: release(BROKEN, ['windows', 'linux']),
      desktopReleases: [],
    });
    stubStoredCache();
    answer({
      [`${base}.atom`]: () => new Response(feed),
      [`${api}?per_page=100`]: () =>
        Response.json([release(NEWER, ['macos'], marker(NEWER))]),
    });
    expect(platforms(await read(older))).toEqual(['linux', 'macos', 'windows']);
    // An outage alone keeps the newer build; a confirmed removal does not.
    answer({ [`${base}.atom`]: () => new Response(feed) });
    expect(platforms(await read(older))).toContain('macos');
    answer({
      [`${base}.atom`]: () => new Response(feed),
      [`${base}/expanded_assets/${NEWER}`]: () =>
        new Response(null, { status: 404 }),
    });
    expect(platforms(await read(older))).toEqual(['linux', 'windows']);
    expect(
      platforms((await readCachedDesktopRelease())?.release ?? null)
    ).toEqual(['linux', 'windows']);
    // A catalog that still lists the missing release changes nothing.
    answer({
      [`${base}.atom`]: () => new Response(feed),
      [`${base}/expanded_assets/${NEWER}`]: () =>
        new Response(null, { status: 404 }),
      [`${api}?per_page=100`]: () =>
        Response.json([release(NEWER, ['macos'], marker(NEWER))]),
    });
    expect(platforms(await read(older))).toEqual(['linux', 'windows']);
    const record = asRecordedStatus(listing(marker(NEWER))!);
    expect(await read(record)).toBeNull();
  });

  describe('when GitHub deleted a release', () => {
    const entry = (tag: string) =>
      `<feed><entry><link rel="alternate" href="${base}/tag/${tag}"/></entry></feed>`;
    const answer = (gone: string[], catalog: unknown[] | null, feed = '') =>
      vi.stubGlobal(
        'fetch',
        vi.fn(async (url: string) => {
          if (gone.some((tag) => url === `${base}/expanded_assets/${tag}`))
            return new Response(null, { status: 404 });
          if (url === `${base}.atom` && feed) return new Response(entry(feed));
          if (url === `${api}?per_page=100` && catalog)
            return Response.json(catalog);
          return new Response(null, { status: 503 });
        })
      );
    const saved = async () =>
      platforms((await readCachedDesktopRelease())?.release ?? null);

    it('drops its packages from an immutable record', async () => {
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      const record = asRecordedStatus(
        listing(marker(NEWER), [release(BROKEN, ['windows', 'linux'])])!
      );
      for (const feed of ['', BROKEN, NEWER]) {
        stubStoredCache();
        answer([], null, feed);
        expect(platforms(await read(record))).toEqual(['linux', 'windows']);
        answer([BROKEN], null, feed);
        expect(await read(record)).toBeNull();
        expect(await saved()).toBeUndefined();
      }
      // An older release that still exists takes its place.
      answer([BROKEN], [release(BROKEN), release(OLDER, ['windows'])], BROKEN);
      const older = await read(record);
      expect(older?.downloads.map(({ tag }) => tag)).toEqual([OLDER]);
    });

    it('does not bring it back from a stale catalog later', async () => {
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      stubStoredCache();
      const stale = [
        release(NEWER, ['macos'], marker(NEWER)),
        release(BROKEN, ['windows', 'linux']),
      ];
      const older = parseReleaseStatus('desktop', {
        schema: 1,
        platform: 'desktop',
        channel: 'beta',
        store: 'github-release',
        version: '0.27.58',
        build: 1000040,
        desktopRelease: release(BROKEN, ['windows', 'linux']),
        desktopReleases: [],
      });
      answer([NEWER], stale, NEWER);
      expect(platforms(await read(older))).toEqual(['linux', 'windows']);
      expect(platforms(await getDesktopRelease())).toEqual([
        'linux',
        'windows',
      ]);
      expect(await saved()).toEqual(['linux', 'windows']);
      answer([], stale, NEWER);
      expect(platforms(await getDesktopRelease())).toContain('macos');
    });

    it('does not restore it from the edge cache', async () => {
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      stubStoredCache();
      answer([], [release(BROKEN, ['windows']), release(OLDER, ['linux'])]);
      await getDesktopRelease();
      answer([BROKEN], null);
      expect(platforms(await getDesktopRelease())).toEqual(['linux']);
      expect(await saved()).toEqual(['linux']);
    });

    it('offers the older release the catalog also lists', async () => {
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      stubStoredCache();
      answer([BROKEN], [release(BROKEN), release(OLDER, ['windows'])]);
      const older = await getDesktopRelease();
      expect(older?.downloads.map(({ tag }) => tag)).toEqual([OLDER]);
    });
  });

  it('keeps saved Windows and Linux beside a fresh macOS build', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    stubStoredCache();
    stubFetch({
      [`${api}?per_page=100`]: [release(BROKEN, ['windows', 'linux'])],
    });
    await getDesktopRelease();
    stubFetch({});
    const macosOnly = parseReleaseStatus('desktop', {
      schema: 1,
      platform: 'desktop',
      channel: 'beta',
      store: 'github-release',
      version: '0.27.59',
      build: 1000041,
      desktopRelease: release(NEWER, ['macos'], marker(NEWER)),
    });
    const all = ['linux', 'macos', 'windows'];
    expect(platforms(await read(macosOnly))).toEqual(all);
    expect(platforms(await getDesktopRelease())).toEqual(all);
  });

  it('keeps offering the same packages when the status is lost too', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const now = vi.spyOn(Date, 'now').mockReturnValue(50_000);
    stubStoredCache();
    stubFetch({});
    await read(listing(marker(NEWER)));
    const { expiresAt } = (await readCachedDesktopRelease())!;
    now.mockReturnValue(60_000);
    const older = parseReleaseStatus('desktop', {
      schema: 1,
      platform: 'desktop',
      channel: 'beta',
      store: 'github-release',
      version: '0.27.58',
      build: 1000040,
      desktopRelease: release(BROKEN, ['windows', 'linux']),
      desktopReleases: [],
    });
    vi.mocked(fetch).mockImplementation(async (url) =>
      url === `${base}.atom`
        ? new Response(
            `<feed><entry><link rel="alternate" href="${base}/tag/${NEWER}"/></entry></feed>`
          )
        : new Response(null, { status: 503 })
    );
    const all = ['linux', 'macos', 'windows'];
    expect(platforms(await read(older))).toEqual(all);
    expect(platforms(await getDesktopRelease())).toEqual(all);
    expect((await readCachedDesktopRelease())?.expiresAt).toBe(expiresAt);
  });

  it('keeps the saved expiry when it trims an entry', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const now = vi.spyOn(Date, 'now').mockReturnValue(50_000);
    stubStoredCache();
    stubFetch({});
    await read(listing(marker(NEWER), [release(BROKEN, ['linux'])]));
    const { expiresAt } = (await readCachedDesktopRelease())!;
    now.mockReturnValue(60_000);
    await read(listing('', [release(BROKEN, ['windows']), null]));
    const trimmed = await readCachedDesktopRelease();
    expect(platforms(trimmed!.release)).toEqual(['linux', 'windows']);
    expect(trimmed!.expiresAt).toBe(expiresAt);
  });

  it('reads current notes when only the immutable record is left', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const record = asRecordedStatus(
      listing(marker(NEWER), [release(BROKEN, ['windows'])])!
    );
    expect(record).toMatchObject({
      build: 1000041,
      desktopComplete: false,
      macos: { state: 'unknown' },
    });
    for (const [body, offered] of [
      ['', ['windows']],
      [marker(NEWER), ['macos', 'windows']],
    ] as const) {
      stubStoredCache();
      stubFetch({
        [`${api}?per_page=100`]: [release(NEWER, ['macos'], body)],
      });
      expect(platforms(await read(record))).toEqual(offered);
    }
    const macosOnly = asRecordedStatus(listing(marker(NEWER))!);
    expect(macosOnly.desktopRelease).toBeUndefined();
  });

  it('never restores it while a newer release cannot be read', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    stubStoredCache();
    stubFetch({});
    // The list speaks for every platform, so saved Linux does not return either.
    await read(listing(marker(NEWER), [release(BROKEN, ['linux'])]));
    const feed = `<feed><entry><link rel="alternate" href="${base}/tag/desktop-v0.27.60-1000043"/></entry></feed>`;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) =>
        url === `${base}.atom`
          ? new Response(feed)
          : new Response(null, { status: 503 })
      )
    );
    const withWindows = listing('', [release(BROKEN, ['windows'])]);
    expect(platforms(await read(withWindows))).toEqual(['windows']);
    // The REST catalog cannot bring it back either.
    vi.mocked(fetch).mockImplementation(async (url) =>
      url === `${base}.atom`
        ? new Response(feed)
        : url === `${api}?per_page=100`
          ? Response.json([release(NEWER, ['macos'], marker(NEWER))])
          : new Response(null, { status: 503 })
    );
    expect(platforms(await read(withWindows))).toEqual(['windows']);
  });
});
