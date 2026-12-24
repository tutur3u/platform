import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
// These tests cover GitHub and the saved copy; the copy that ships with the
// website is covered in desktop-release-shipped.test.ts.
vi.mock('./desktop-release-shipped', () => ({
  readShippedDesktopRelease: () => null,
}));
vi.mock('next/cache', () => ({ cacheLife: vi.fn() }));

import { parseReleaseStatus } from './app-release-status';
import {
  installedMacosMarker,
  isDesktopPlatformHeld,
  isWithheldDesktopDownload,
  MACOS_APPROVED_RELEASES,
  MACOS_HELD_TAGS,
  MACOS_HELD_THROUGH_BUILD,
  MACOS_HOLD_POLICY,
  withholdDesktopDownloads,
} from './desktop-download-holds';
import {
  DESKTOP_PACKAGES,
  findDesktopRelease,
  parseDesktopRelease,
} from './desktop-downloads';
import { getDesktopRelease } from './desktop-downloads.server';
import { parseDesktopReleaseAssets } from './desktop-release-assets';
import { readCachedDesktopRelease } from './desktop-release-cache.server';
import {
  BROKEN,
  OLDER,
  NEWER,
  base,
  api,
  ALL,
  DMG,
  marker,
  release,
  platforms,
  stubEdgeCache,
  stubStoredCache,
  stubFetch,
} from './desktop-release-test-fixtures';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('macOS direct download hold', () => {
  const mac = (tag: string, extra: Record<string, string> = {}) => ({
    platform: 'macos' as const,
    tag,
    sha256: DMG,
    ...extra,
  });

  it('ships with every existing macOS build held and no approvals', () => {
    expect(MACOS_HELD_THROUGH_BUILD).toBe(1000040);
    expect(MACOS_HELD_TAGS.size).toBe(0);
    expect(MACOS_APPROVED_RELEASES).toEqual({});
    expect(isDesktopPlatformHeld('macos')).toBe(true);
    for (const platform of ['windows', 'linux'] as const) {
      expect(isDesktopPlatformHeld(platform)).toBe(false);
      expect(
        isWithheldDesktopDownload({ platform, tag: BROKEN, sha256: DMG })
      ).toBe(false);
    }
  });

  it('holds old, unknown and run-ID tags even with launch proof', () => {
    for (const tag of [
      BROKEN,
      OLDER,
      'desktop-v0.27.4',
      'desktop-v0.26.0-40215487156',
      'desktop-v0.27.59-2100000000',
      'not-a-tag',
    ])
      expect(
        isWithheldDesktopDownload(mac(tag, { installVerified: DMG }))
      ).toBe(true);
  });

  it('holds a newer build without proof of its exact bytes', () => {
    expect(isWithheldDesktopDownload(mac(NEWER))).toBe(true);
    expect(
      isWithheldDesktopDownload(mac(NEWER, { installVerified: 'd'.repeat(64) }))
    ).toBe(true);
    expect(
      isWithheldDesktopDownload(mac(NEWER, { installVerified: DMG }))
    ).toBe(false);
  });

  it('honours explicit approvals and explicit holds by exact bytes', () => {
    const approve = { ...MACOS_HOLD_POLICY, approved: { [NEWER]: DMG } };
    expect(isWithheldDesktopDownload(mac(NEWER), approve)).toBe(false);
    expect(
      isWithheldDesktopDownload(mac(NEWER), {
        ...MACOS_HOLD_POLICY,
        approved: { [NEWER]: 'd'.repeat(64) },
      })
    ).toBe(true);
    // An approval never revives a build at or below the held range.
    expect(
      isWithheldDesktopDownload(mac(BROKEN), {
        ...MACOS_HOLD_POLICY,
        approved: { [BROKEN]: DMG },
      })
    ).toBe(true);
    const held = { ...approve, heldTags: new Set([NEWER]) };
    expect(
      isWithheldDesktopDownload(mac(NEWER, { installVerified: DMG }), held)
    ).toBe(true);
  });

  it('reads only one well-formed marker for the same tag', () => {
    expect(installedMacosMarker(marker(NEWER), NEWER)).toBe(DMG);
    expect(installedMacosMarker(`notes\n${marker(NEWER)}\n`, NEWER)).toBe(DMG);
    for (const body of [
      undefined,
      '',
      marker(BROKEN),
      marker(NEWER, 'C'.repeat(64)),
      `${marker(NEWER)}\n${marker(NEWER)}`,
      `  ${marker(NEWER)}`,
      '<!-- tuturuuu-desktop-macos-installed {"tag": -->',
      `<!-- tuturuuu-desktop-macos-installed ${JSON.stringify([NEWER, DMG])} -->`,
    ])
      expect(installedMacosMarker(body, NEWER)).toBeNull();
  });

  it('keeps Windows and Linux from a held release', () => {
    const parsed = parseDesktopRelease(release(BROKEN, ALL, marker(BROKEN)));
    expect(parsed?.tag).toBe(BROKEN);
    expect(platforms(parsed)).toEqual(['linux', 'windows']);
    expect(JSON.stringify(parsed)).not.toContain('.dmg');
  });

  it('offers a newer macOS package only with the publisher marker', () => {
    expect(platforms(parseDesktopRelease(release(NEWER)))).toEqual([
      'linux',
      'windows',
    ]);
    const marked = parseDesktopRelease(release(NEWER, ALL, marker(NEWER)));
    expect(platforms(marked)).toEqual(['linux', 'macos', 'windows']);
    expect(
      marked?.downloads.find((item) => item.platform === 'macos')
    ).toMatchObject({ installVerified: DMG, sha256: DMG });
    // A marker for other bytes is not proof for these.
    expect(
      platforms(
        parseDesktopRelease(release(NEWER, ALL, marker(NEWER, 'd'.repeat(64))))
      )
    ).toEqual(['linux', 'windows']);
  });

  it('reads a held macOS-only release as no release', () => {
    expect(parseDesktopRelease(release(BROKEN, ['macos']))).toBeNull();
    expect(parseDesktopRelease(release(NEWER, ['macos']))).toBeNull();
  });

  it('still rejects unknown assets', () => {
    const value = release(BROKEN);
    value.assets.push({ ...value.assets[0]!, name: 'extra.zip' });
    expect(parseDesktopRelease(value)).toBeNull();
  });

  it('never falls back to an older held macOS build in the catalog', () => {
    const fallback = findDesktopRelease([
      release(NEWER, ['windows']),
      release(BROKEN, ALL, marker(BROKEN)),
      release(OLDER, ['macos'], marker(OLDER)),
      release('desktop-v0.27.4', ['macos']),
    ]);
    expect(platforms(fallback)).toEqual(['linux', 'windows']);
    expect(
      fallback?.downloads.find((item) => item.platform === 'windows')?.tag
    ).toBe(NEWER);
  });

  it('prefers the highest marked macOS build when releases arrive out of order', () => {
    const later = 'desktop-v0.27.60-1000043';
    const found = findDesktopRelease([
      release(NEWER, ALL, marker(NEWER)),
      release(later, ['macos', 'linux'], marker(later)),
    ]);
    expect(
      found?.downloads.find((item) => item.platform === 'macos')?.tag
    ).toBe(later);
    expect(
      found?.downloads.find((item) => item.platform === 'linux')?.tag
    ).toBe(NEWER);
  });

  it('skips every macOS package in the public asset listing', () => {
    for (const tag of [BROKEN, NEWER]) {
      const rows = ALL.map((platform) => {
        const { name } = DESKTOP_PACKAGES[platform];
        return (
          `<li><a href="/tutur3u/platform/releases/download/${tag}/${name}">${name}</a>` +
          `<clipboard-copy aria-label="Copy to clipboard digest for ${name}" value="sha256:${DMG}"></clipboard-copy></li>`
        );
      }).join('');
      expect(
        platforms(parseDesktopReleaseAssets(tag, `<ul>${rows}</ul>`))
      ).toEqual(['linux', 'windows']);
    }
  });

  it('removes unproven packages from merged releases', () => {
    const parsed = parseDesktopRelease(release(BROKEN, ['windows']));
    const windows = parsed!.downloads[0]!;
    const macos = {
      ...windows,
      platform: 'macos' as const,
      architecture: 'universal' as const,
      sha256: DMG,
      url: `${base}/download/${BROKEN}/${DESKTOP_PACKAGES.macos.name}`,
    };
    expect(
      withholdDesktopDownloads({ ...parsed!, downloads: [macos] })
    ).toBeNull();
    expect(
      platforms(
        withholdDesktopDownloads({ ...parsed!, downloads: [macos, windows] })
      )
    ).toEqual(['windows']);
    expect(withholdDesktopDownloads(parsed)).toBe(parsed);
  });

  it('serves no held macOS package from the catalog', async () => {
    stubEdgeCache();
    stubFetch({
      [`${api}?per_page=100`]: [
        release(BROKEN, ALL, marker(BROKEN)),
        release(OLDER),
      ],
    });
    expect(platforms(await getDesktopRelease('0.27.58', 1000040))).toEqual([
      'linux',
      'windows',
    ]);
  });

  it('needs no REST request while the newest macOS-only release is unproven', async () => {
    stubEdgeCache();
    const fetch = vi.fn(
      async (_url: string) =>
        new Response(
          `<feed><entry><link rel="alternate" href="${base}/tag/${NEWER}"/></entry></feed>`
        )
    );
    vi.stubGlobal('fetch', fetch);
    const status = parseReleaseStatus('desktop', {
      schema: 1,
      platform: 'desktop',
      channel: 'beta',
      store: 'github-release',
      version: '0.27.59',
      build: 1000041,
      desktopRelease: release(NEWER, ['macos']),
      desktopReleases: [release(BROKEN, ['windows', 'linux'])],
    });
    expect(status?.macos).toEqual({ state: 'withheld', reason: 'unproven' });
    expect(
      platforms(
        await getDesktopRelease(
          '0.27.59',
          1000041,
          status?.desktopRelease,
          status?.desktopComplete
        )
      )
    ).toEqual(['linux', 'windows']);
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([`${base}.atom`]);
  });

  it('serves a marked newer macOS package from the catalog', async () => {
    stubEdgeCache();
    stubFetch({
      [`${api}?per_page=100`]: [release(NEWER, ALL, marker(NEWER))],
    });
    expect(platforms(await getDesktopRelease('0.27.59', 1000041))).toEqual([
      'linux',
      'macos',
      'windows',
    ]);
  });

  it('removes an unproven package from any lookup result, last', async () => {
    stubEdgeCache();
    stubFetch({});
    // Status records are parsed before they get here; this one is not, so
    // only the final filter can remove the DMG.
    const parsed = parseDesktopRelease(release(NEWER, ['windows']))!;
    const windows = parsed.downloads[0]!;
    const manifest = {
      ...parsed,
      downloads: [
        windows,
        {
          ...windows,
          platform: 'macos' as const,
          architecture: 'universal' as const,
          sha256: DMG,
          url: `${base}/download/${NEWER}/${DESKTOP_PACKAGES.macos.name}`,
        },
      ],
    };
    expect(
      platforms(await getDesktopRelease('0.27.59', 1000041, manifest))
    ).toEqual(['windows']);
  });

  it('serves a cached macOS package only with its stored proof', async () => {
    const cache = stubEdgeCache();
    const entry = (tag: string, proof?: string) =>
      Response.json({
        savedAt: Date.now() - 1000,
        release: {
          tag,
          downloads: ALL.map((platform) => ({
            platform,
            tag,
            unsigned: false,
            size: 12345,
            sha256: platform === 'macos' ? DMG : 'a'.repeat(64),
            ...(platform === 'macos' && proof
              ? { installVerified: proof }
              : {}),
          })),
        },
      });
    cache.match.mockResolvedValueOnce(entry(BROKEN, DMG));
    expect(await readCachedDesktopRelease()).toBeNull();
    cache.match.mockResolvedValueOnce(entry(NEWER));
    expect(await readCachedDesktopRelease()).toBeNull();
    cache.match.mockResolvedValueOnce(entry(NEWER, DMG));
    expect(
      platforms((await readCachedDesktopRelease())?.release ?? null)
    ).toEqual(['linux', 'macos', 'windows']);
  });

  it('holds ambiguous proof read from the REST catalog', async () => {
    stubStoredCache();
    stubFetch({
      [`${api}?per_page=100`]: [
        release(NEWER, ALL, `${marker(NEWER)}\n${marker(NEWER)} trailing`),
      ],
    });
    expect(platforms(await getDesktopRelease())).toEqual(['linux', 'windows']);
    expect(platforms((await readCachedDesktopRelease())!.release)).toEqual([
      'linux',
      'windows',
    ]);
  });
});
