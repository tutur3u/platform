import { describe, expect, it, vi } from 'vitest';

// The catalog rules are tested with no platform held; the hold itself is
// covered in desktop-download-holds.test.ts.
vi.mock('@tuturuuu/utils/desktop-download-holds', async (original) => ({
  ...(await original<
    typeof import('@tuturuuu/utils/desktop-download-holds')
  >()),
  installedMacosMarker: () => null,
  isDesktopPlatformHeld: () => false,
  isWithheldDesktopDownload: () => false,
  ledgerBuild: () => null,
  withholdDesktopDownloads: <T>(release: T) => release,
}));
import {
  DESKTOP_PACKAGES,
  findDesktopRelease,
  parseDesktopRelease,
} from './desktop-downloads';

const tag = 'desktop-v0.9.2-123';
const base = 'https://github.com/tutur3u/platform/releases';
function release() {
  return {
    tag_name: tag,
    draft: false,
    prerelease: true,
    html_url: `${base}/tag/${tag}`,
    assets: Object.values(DESKTOP_PACKAGES).map(({ name }) => ({
      name,
      state: 'uploaded',
      size: 12345,
      digest: `sha256:${'a'.repeat(64)}`,
      browser_download_url: `${base}/download/${tag}/${name}`,
    })),
  };
}

describe('public desktop downloads', () => {
  it('describes the installers and labels explicitly unsigned Windows builds', () => {
    const manifest = parseDesktopRelease({
      ...release(),
      body: '## Known issues\n\n- Windows packages are UNSIGNED for now. SmartScreen may warn.',
    });
    expect(manifest?.downloads).toMatchObject([
      {
        platform: 'windows',
        architecture: 'x64',
        minimumOs: '10',
        unsigned: true,
      },
      {
        platform: 'macos',
        architecture: 'universal',
        minimumOs: '13.5',
        unsigned: false,
      },
      {
        platform: 'linux',
        architecture: 'x64',
        minimumOs: '24.04',
        unsigned: false,
      },
    ]);
  });
  it('selects a complete release with provider checksums', () => {
    expect(parseDesktopRelease(release())?.downloads).toHaveLength(3);
    expect(
      findDesktopRelease([{ ...release(), draft: true }, release()])?.tag
    ).toBe(tag);
  });
  it('accepts run-free tags ahead of legacy run-suffixed tags', () => {
    const next = 'desktop-v0.9.3';
    const current = {
      ...release(),
      tag_name: next,
      html_url: `${base}/tag/${next}`,
      assets: release().assets.map((asset) => ({
        ...asset,
        browser_download_url: `${base}/download/${next}/${asset.name}`,
      })),
    };
    expect(findDesktopRelease([current, release()])?.tag).toBe(next);
    expect(
      parseDesktopRelease({ ...current, tag_name: 'desktop-v0.9.3-rc1' })
    ).toBeNull();
  });
  it('preserves the latest available package per platform across independent releases', () => {
    const linux = { ...release(), assets: release().assets.slice(2) };
    expect(
      parseDesktopRelease(linux)?.downloads.map((download) => download.platform)
    ).toEqual(['linux']);
    const older = release();
    const combined = findDesktopRelease([linux, older]);
    expect(combined?.downloads).toHaveLength(3);
    expect(combined?.downloads[0]?.platform).toBe('linux');
  });
  it('rejects drafts and empty releases', () => {
    expect(parseDesktopRelease({ ...release(), draft: true })).toBeNull();
    expect(parseDesktopRelease({ ...release(), assets: [] })).toBeNull();
  });
  const offered = (value: unknown) =>
    parseDesktopRelease(value)?.downloads.map(({ platform }) => platform);
  it('leaves out only the package that does not verify', () => {
    const { assets } = release();
    for (const extra of [assets[0], { ...assets[0], digest: null }])
      expect(offered({ ...release(), assets: [...assets, extra] })).toEqual([
        'macos',
        'linux',
      ]);
    // A file the release workflow never publishes rejects the whole release.
    for (const foreign of [{ ...assets[0], name: 'notes.txt' }, null])
      expect(
        offered({ ...release(), assets: [...assets, foreign] })
      ).toBeUndefined();
    for (const change of [
      { digest: null },
      { state: 'new' },
      { size: -1 },
      { size: 1.5 },
    ]) {
      const input = release();
      Object.assign(input.assets[0]!, change);
      expect(offered(input)).toEqual(['macos', 'linux']);
      expect(
        parseDesktopRelease({ ...input, assets: [input.assets[0]] })
      ).toBeNull();
    }
  });
  it('rejects external, credential-bearing, traversal, and unrelated release links', () => {
    for (const url of [
      'https://evil.test/app.exe',
      `${base}/download/${tag}/../secret`,
      `https://github.com@evil.test/app`,
    ]) {
      const input = release();
      input.assets[0]!.browser_download_url = url;
      expect(offered(input)).toEqual(['macos', 'linux']);
      expect(JSON.stringify(parseDesktopRelease(input))).not.toContain(url);
    }
    expect(
      parseDesktopRelease({ ...release(), html_url: 'https://evil.test' })
    ).toBeNull();
    expect(
      parseDesktopRelease({ ...release(), tag_name: '../main' })
    ).toBeNull();
    expect(
      parseDesktopRelease({ ...release(), tag_name: 'v0.9.2' })
    ).toBeNull();
  });
  it('handles unavailable or malformed provider results safely', () => {
    for (const value of [null, {}, 'error', [], [null, {}, []]]) {
      expect(findDesktopRelease(value)).toBeNull();
    }
  });
});
