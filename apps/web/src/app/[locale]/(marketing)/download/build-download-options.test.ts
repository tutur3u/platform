import type { MacosDownloadAvailability } from '@tuturuuu/utils/desktop-availability';
import { describe, expect, it, vi } from 'vitest';
import { DESKTOP_PACKAGES, parseDesktopRelease } from '@/lib/desktop-downloads';

vi.mock('server-only', () => ({}));

import { buildDownloadOptions } from './build-download-options';
import { downloadCopy } from './copy';

const t = downloadCopy('en');

const mobile = {
  ios: { store: null, betaUrl: null },
  android: { store: null, betaUrl: null },
};
const status = { ios: null, android: null, desktop: null };
const listed = (macos: MacosDownloadAvailability) => ({
  ...status,
  desktop: {
    version: '0.27.58',
    build: 1000040,
    note: null,
    desktopComplete: true,
    macos,
  },
});
const unproven = listed({ state: 'withheld', reason: 'unproven' });

describe('desktop beta platform cards', () => {
  it('shows the exact published package and no CTA for a missing platform', () => {
    const tag = 'desktop-v0.27.28-1000001';
    const base = 'https://github.com/tutur3u/platform/releases';
    const { name } = DESKTOP_PACKAGES.windows;
    const url = `${base}/download/${tag}/${name}`;
    const sha256 = 'a'.repeat(64);
    const release = parseDesktopRelease({
      tag_name: tag,
      draft: false,
      prerelease: true,
      html_url: `${base}/tag/${tag}`,
      body: '- Windows packages are UNSIGNED for now. SmartScreen may warn.',
      assets: [
        {
          name,
          state: 'uploaded',
          size: 1024 * 1024,
          digest: `sha256:${sha256}`,
          browser_download_url: url,
        },
      ],
    });

    const options = buildDownloadOptions(t, release, mobile, unproven);

    expect(options.windows).toMatchObject({
      architecture: 'x64',
      action: {
        href: url,
        label: 'Download for Windows',
        shortLabel: 'Download',
      },
      facts: '0.27.28 beta · 1 MB · Windows 10 or later, 64-bit Intel or AMD',
      note: { title: 'The installer isn’t signed', sha256 },
    });
    expect(options.windows.note?.points.join()).toContain(
      'SmartScreen may warn you.'
    );
    expect(options.linux.action).toBeNull();
    expect(options.linux.missing).toBeUndefined();
    expect(options.linux.help).toBeUndefined();
    expect(options.web.action?.href).toBe('/login');
  });

  it('offers the web app while the macOS download is held', () => {
    const tag = 'desktop-v0.27.58-1000040';
    const base = 'https://github.com/tutur3u/platform/releases';
    // The DMG is published on the release, but no macOS build is verified.
    const release = parseDesktopRelease({
      tag_name: tag,
      draft: false,
      prerelease: true,
      html_url: `${base}/tag/${tag}`,
      assets: Object.values(DESKTOP_PACKAGES).map(({ name }) => ({
        name,
        state: 'uploaded',
        size: 1024 * 1024,
        digest: `sha256:${'a'.repeat(64)}`,
        browser_download_url: `${base}/download/${tag}/${name}`,
      })),
    });

    const options = buildDownloadOptions(t, release, mobile, unproven);

    expect(options.macos).toEqual({
      platform: 'macos',
      name: 'Mac',
      lead: 'Your work, on your Mac.',
      facts: 'macOS 13.5 or later',
      action: options.web.action,
      missing: {
        label: 'Not available right now',
        note: 'We only offer Mac builds that pass an install check, and none is available right now. Use Tuturuuu in your browser in the meantime.',
      },
    });
    expect(options.macos.action).toEqual({
      href: '/login',
      label: 'Open in browser',
      external: false,
    });
    expect(JSON.stringify(options)).not.toContain('.dmg');
    for (const platform of ['windows', 'linux'] as const)
      expect(options[platform]).toMatchObject({
        action: {
          href: `${base}/download/${tag}/${DESKTOP_PACKAGES[platform].name}`,
        },
        facts: expect.stringMatching(/^0\.27\.58 beta · 1 MB · /),
      });
  });

  it('claims an install problem only for a withdrawn macOS release', () => {
    const card = (value: Parameters<typeof buildDownloadOptions>[3]) =>
      buildDownloadOptions(t, null, mobile, value);
    const withdrawn = card(listed({ state: 'withheld', reason: 'withdrawn' }));
    expect(withdrawn.macos.missing?.label).toBe('Download paused');
    expect(withdrawn.macos.missing?.note).toContain('has an install problem');

    for (const options of [card(unproven), card(status)])
      expect(options.macos.missing?.note).not.toContain('problem');
  });

  it('says the release data is unreadable instead of promising a download', () => {
    const options = buildDownloadOptions(t, null, mobile, status);
    for (const [platform, name] of [
      ['macos', 'Mac'],
      ['windows', 'Windows'],
      ['linux', 'Linux'],
    ] as const)
      expect(options[platform]).toMatchObject({
        action: options.web.action,
        missing: {
          label: 'Release info unavailable',
          note: `We couldn't load the latest ${name} release. Try again in a few minutes, or use Tuturuuu in your browser.`,
        },
      });
  });

  it.each(['ios', 'android'] as const)(
    'offers the %s beta unless none is known to exist',
    (platform) => {
      const betaUrl = 'https://example.com/beta';
      const option = (value: 'unknown' | null, url: string | null = betaUrl) =>
        buildDownloadOptions(
          t,
          null,
          { ...mobile, [platform]: { store: null, betaUrl: url } },
          { ...status, [platform]: value }
        )[platform];
      expect(option('unknown').action).toEqual({
        href: betaUrl,
        label: 'Get the beta',
        external: true,
      });
      // No version is known, so none is named.
      expect(option('unknown').facts).toMatch(/^(?:iOS|Android) /);
      expect(option('unknown').note?.links).toMatchObject([
        { href: '/contact' },
      ]);
      const requestAccess = { href: '/contact', label: 'Request early access' };
      expect(option(null).action).toMatchObject(requestAccess);
      expect(option('unknown', null).action).toMatchObject(requestAccess);
      expect(option('unknown', null).note).toBeUndefined();
    }
  );

  it('offers the store first and keeps the beta in the note', () => {
    const store = {
      url: 'https://apps.apple.com/app/example',
      release: { version: '1.2.0', build: null },
    };
    const betaUrl = 'https://testflight.apple.com/join/example';
    const beta = { version: '1.3.0', build: 7, note: null };
    const ios = (listing: typeof store | null) =>
      buildDownloadOptions(
        t,
        null,
        { ...mobile, ios: { store: listing, betaUrl } },
        { ...status, ios: beta }
      ).ios;

    expect(ios(store).action).toMatchObject({
      href: store.url,
      label: 'Get the app',
    });
    expect(ios(store).facts).toBe('1.2.0 · iOS or iPadOS 15 or later');
    expect(ios(store).note?.links).toMatchObject([
      { href: betaUrl, label: 'Join the beta · iPhone and iPad' },
      { href: '/contact' },
    ]);
    expect(ios(null).action).toMatchObject({
      href: betaUrl,
      label: 'Get the beta',
    });
    expect(ios(null).facts).toBe('1.3.0 · iOS or iPadOS 15 or later');
    expect(ios(null).note?.links).toMatchObject([{ href: '/contact' }]);
  });
});
