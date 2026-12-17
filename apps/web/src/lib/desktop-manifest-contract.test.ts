// What the desktop pipeline writes must read back as the download the page
// offers. The fixture is the published release 1000041, notes included.
import {
  getMacosDownloadAvailability,
  readDesktopStatus,
} from '@tuturuuu/utils/desktop-availability';
import {
  installedMacosMarker,
  ledgerBuild,
  MACOS_HOLD_POLICY,
} from '@tuturuuu/utils/desktop-download-holds';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ledgerBuildOf,
  provenMacosMarker,
  readDesktopDownloads,
  updatesDesktopManifest,
} from '../../../../scripts/app-version/desktop-manifest.mjs';
import published from '../../../../scripts/app-version/fixtures/desktop-release-1000041.json';
import { parseReleaseStatus } from './app-release-status';
import { parseDesktopRelease } from './desktop-downloads';

const TAG = 'desktop-v0.27.59-1000041';
const DMG = 'abfd2c210ed1e2663515eeb184ecc78e38f3e443bed894612ad3e7d6d2c28063';
const base = 'https://github.com/tutur3u/platform/releases';
const NAME = 'tuturuuu-desktop-macos-installed';
const MARKER = published.body
  .split('\n')
  .find((line) => line.includes('macos-installed'))!;

function earlier(tag: string, names: string[], patch = {}) {
  return {
    tag_name: tag,
    target_commitish: 'e'.repeat(40),
    draft: false,
    prerelease: true,
    html_url: `${base}/tag/${tag}`,
    body: '- Windows packages are UNSIGNED for now. SmartScreen may warn.',
    assets: names.map((name) => ({
      name,
      state: 'uploaded',
      browser_download_url: `${base}/download/${tag}/${name}`,
      size: 25,
      digest: `sha256:${'b'.repeat(64)}`,
      ...patch,
    })),
  };
}
const LINUX = earlier('desktop-v0.27.58-1000040', [
  'Tuturuuu-linux-x64.deb',
  'Tuturuuu-macos-universal.dmg',
]);
const WINDOWS = earlier('desktop-v0.27.58-1000039', [
  'Tuturuuu-linux-x64.deb',
  'Tuturuuu-windows-x64-setup.exe',
]);

async function status(
  body = published.body,
  releases: unknown[] = [LINUX, WINDOWS]
) {
  const document = {
    schema: 1,
    platform: 'desktop',
    channel: 'beta',
    store: 'github-release',
    version: '0.27.59',
    build: 1000041,
    sha: published.target_commitish,
  };
  const request = async (path: string) =>
    path.includes('/tags/')
      ? { ...published, body }
      : [{ ...published, body }, ...releases];
  return { ...document, ...(await readDesktopDownloads(request, document)) };
}

const offers = (document: unknown) =>
  readDesktopStatus(document)
    .release?.downloads.map(({ platform, tag }) => [platform, tag])
    .sort();

afterEach(() => vi.restoreAllMocks());

describe('published desktop status', () => {
  it('offers the proven macOS build and the newest package of each platform', async () => {
    const document = await status();
    expect(getMacosDownloadAvailability(document)).toEqual({
      state: 'offered',
      tag: TAG,
      url: `${base}/download/${TAG}/Tuturuuu-macos-universal.dmg`,
      sha256: DMG,
    });
    expect(offers(document)).toEqual([
      ['linux', LINUX.tag_name],
      ['macos', TAG],
      ['windows', WINDOWS.tag_name],
    ]);
    expect(
      readDesktopStatus(document).release?.downloads.find(
        (item) => item.platform === 'windows'
      )?.unsigned
    ).toBe(true);
  });

  it.each([
    ['no marker', published.body.replace(MARKER, '')],
    ['another tag', published.body.replace(MARKER, MARKER.replace('41', '42'))],
    [
      'another disk image',
      published.body.replace(MARKER, MARKER.replace(DMG, 'c'.repeat(64))),
    ],
    ['two markers', `${published.body}\n${MARKER}`],
    ['a second, malformed marker', `${published.body}\n${MARKER} trailing`],
    ['an indented marker', published.body.replace(MARKER, `  ${MARKER}`)],
    ['a marker after a lone carriage return', `${MARKER}\r${MARKER} trailing`],
    ['a marker named in a sentence', `${published.body}\n${NAME} is set`],
    [
      'two disk images in one marker',
      MARKER.replace(',', `,"sha256":"${'b'.repeat(64)}",`),
    ],
    [
      'two tags in one marker',
      MARKER.replace('{"tag":', '{"tag":"other","tag":'),
    ],
    ['a listed disk image', MARKER.replace(`"${DMG}"`, `["${DMG}"]`)],
    ['no readable disk image', MARKER.replace(`"${DMG}"`, '{"toString":null}')],
  ])('holds macOS with %s and keeps the others', async (_, body) => {
    // The page applies the same rule to notes it reads from GitHub itself.
    expect(provenMacosMarker(body, TAG, `sha256:${DMG}`)).toBeNull();
    expect(installedMacosMarker(body, TAG) === DMG).toBe(false);
    expect(parseDesktopRelease({ ...published, body })).toBeNull();
    const document = await status(body);
    expect(getMacosDownloadAvailability(document)).toEqual({
      state: 'withheld',
      reason: 'unproven',
    });
    expect(offers(document)).toEqual([
      ['linux', LINUX.tag_name],
      ['windows', WINDOWS.tag_name],
    ]);
    expect(JSON.stringify(readDesktopStatus(document).release)).not.toContain(
      '.dmg'
    );
  });

  it('keeps the other platforms when one has no valid package', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const broken = earlier(
      'desktop-v0.27.58-1000039',
      ['Tuturuuu-windows-x64-setup.exe'],
      { digest: null }
    );
    const document = await status(published.body, [LINUX, broken]);
    expect(warn).toHaveBeenCalledOnce();
    expect(offers(document)).toEqual([
      ['linux', LINUX.tag_name],
      ['macos', TAG],
    ]);
    expect(readDesktopStatus(document).complete).toBe(true);
  });

  it('counts the same tags as ledger builds', () => {
    for (const [tag, build] of [
      [TAG, 1000041],
      ['desktop-v0.27.27-1000000', 1000000],
      ['desktop-v1.0.0-1000100', 1000100],
      ['desktop-v0.27.26-1000039', null],
      ['desktop-v0.26.0-40215487156', null],
      ['desktop-v0.28.0-2100000000', null],
      ['desktop-v0.28.0-0', null],
      ['desktop-v0.27.59-01000041', null],
      ['desktop-v0.28.0', null],
      ['v0.28.0-1000041', null],
    ] as const) {
      expect(ledgerBuildOf(tag)).toBe(build);
      expect(ledgerBuild(tag)).toBe(build);
    }
  });

  it('reads notes with Windows line endings the same way', () => {
    const body = published.body.replaceAll('\n', '\r\n');
    expect(provenMacosMarker(body, TAG, `sha256:${DMG}`)).toBe(MARKER);
    expect(installedMacosMarker(body, TAG)).toBe(DMG);
  });

  it('reports a deliberate withdrawal, even with proof', async () => {
    const held = { ...MACOS_HOLD_POLICY, heldTags: new Set([TAG]) };
    const { macos, release } = readDesktopStatus(await status(), held);
    expect(macos).toEqual({ state: 'withheld', reason: 'withdrawn' });
    expect(release?.downloads.map(({ platform }) => platform).sort()).toEqual([
      'linux',
      'windows',
    ]);
  });

  it('claims nothing about macOS when the status cannot say', async () => {
    const document = await status();
    const { desktopReleases: _, ...single } = document;
    for (const value of [
      null,
      'not found',
      { ...document, schema: 2 },
      { ...document, version: '0.27.60' },
      { ...document, version: ['0.27.59'] },
      { ...document, build: 1000041.5 },
      // Unreadable packages say nothing, even in a full list.
      {
        ...document,
        desktopRelease: { ...document.desktopRelease, assets: 'none' },
        desktopReleases: [],
      },
      { ...document, desktopRelease: undefined },
      // A status for a Windows-only release that lists no other releases.
      {
        ...single,
        version: '0.27.58',
        build: 1000039,
        desktopRelease: WINDOWS,
      },
    ]) {
      expect(getMacosDownloadAvailability(value)).toEqual({ state: 'unknown' });
      expect(readDesktopStatus(value).complete).toBe(false);
      // The page reads the same document the same way.
      expect(
        parseReleaseStatus('desktop', value)?.macos?.state ?? 'unknown'
      ).toBe('unknown');
    }
  });

  it('is not a full list when an entry cannot be read', async () => {
    const document = await status();
    expect(readDesktopStatus(document).complete).toBe(true);
    for (const entry of [
      null,
      { ...WINDOWS, html_url: 'https://example.com' },
      // One broken package beside a valid one is still a gap.
      {
        ...WINDOWS,
        assets: [{ ...WINDOWS.assets[0], digest: null }, WINDOWS.assets[1]],
      },
      { ...WINDOWS, assets: [] },
    ]) {
      const partial = { ...document, desktopReleases: [LINUX, entry] };
      expect(readDesktopStatus(partial).complete).toBe(false);
      expect(getMacosDownloadAvailability(partial).state).toBe('offered');
    }
  });

  it('keeps the build the page offers when a broken pointer is corrected', async () => {
    const tag = 'desktop-v0.27.60-1000042';
    const own = earlier(tag, ['Tuturuuu-macos-universal.dmg']);
    const proof = `<!-- ${NAME} ${JSON.stringify({ tag, sha256: 'b'.repeat(64) })} -->`;
    const older = { ...published, body: MARKER };
    const base = {
      ...(await status()),
      version: '0.27.60',
      build: 1000042,
      sha: own.target_commitish,
    };
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    for (const patch of [{ size: 0 }, { state: 'starter' }]) {
      const broken = {
        ...base,
        desktopRelease: {
          ...own,
          body: proof,
          assets: own.assets.map((asset) => ({ ...asset, ...patch })),
        },
        desktopReleases: [older],
      };
      expect(offers(broken)).toEqual([['macos', TAG]]);
      const corrected = {
        ...base,
        desktopRelease: { ...own, body: '' },
        desktopReleases: [],
      };
      // Refused while build 1000041 is still proven, allowed once it is not.
      const answer = (body: string) =>
        updatesDesktopManifest(
          async () => ({ ...published, body }),
          broken,
          corrected
        );
      expect(await answer(published.body)).toBe(false);
      expect(await answer('')).toBe(true);
    }
  });

  it('ignores listed releases that are not older than the status', async () => {
    const document = await status();
    const later = earlier('desktop-v0.27.60-1000043', [
      'Tuturuuu-windows-x64-setup.exe',
    ]);
    expect(
      offers({ ...document, desktopReleases: [later, WINDOWS] })
    ).toContainEqual(['windows', WINDOWS.tag_name]);
  });
});
