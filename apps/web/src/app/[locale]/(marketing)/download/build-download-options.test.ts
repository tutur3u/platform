import type { MacosDownloadAvailability } from '@tuturuuu/utils/desktop-availability';
import { describe, expect, it, vi } from 'vitest';
import { DESKTOP_PACKAGES, parseDesktopRelease } from '@/lib/desktop-downloads';
import en from '../../../../../messages/en.json';

vi.mock('server-only', () => ({}));
vi.mock('next-intl/server', async () => {
  const { createTranslator } = await import('next-intl');
  return {
    getTranslations: () =>
      createTranslator({
        locale: 'en',
        messages: { desktop_download: en.desktop_download },
        namespace: 'desktop_download',
      }),
  };
});

import { buildDownloadContent } from './build-download-options';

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
  it('shows the exact published package and no CTA for a missing platform', async () => {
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

    const { labels, options } = await buildDownloadContent(
      release,
      mobile,
      unproven
    );

    expect(options.windows).toMatchObject({
      beta: true,
      architecture: 'x64',
      action: {
        href: url,
        label: 'Download beta for Windows',
        shortLabel: 'Download beta',
      },
      requirements: 'Windows 10 or later · Intel / AMD 64-bit',
      meta: ['Version 0.27.28 (build 1000001)', '1 MB'],
      sha256,
    });
    expect(options.windows.note).toContain('SmartScreen may warn you.');
    expect(options.linux).toMatchObject({
      beta: false,
      action: null,
      meta: [],
    });
    expect(options.linux.note).toBeUndefined();
    expect(options.linux.sha256).toBeUndefined();
    expect(labels.unavailable).toBe('Coming soon');
    expect(options.web.action?.href).toBe('/login');
    expect(options.web.meta).toEqual(['Nothing to install']);
  });

  it('offers the web app while the macOS download is held', async () => {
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

    const { options } = await buildDownloadContent(release, mobile, unproven);

    expect(options.macos).toEqual({
      platform: 'macos',
      name: 'macOS',
      title: 'Tuturuuu for macOS',
      beta: false,
      requirements: 'macOS 13.5 or later · Apple silicon and Intel',
      meta: ['Not available right now'],
      action: options.web.action,
      note: 'We only offer macOS builds that pass an install check, and none is available right now. Use Tuturuuu in your browser in the meantime.',
    });
    expect(options.macos.action).toEqual({
      href: '/login',
      label: 'Open in browser',
      shortLabel: 'Open',
      external: false,
    });
    expect(JSON.stringify(options)).not.toContain('.dmg');
    for (const platform of ['windows', 'linux'] as const)
      expect(options[platform]).toMatchObject({
        beta: true,
        action: {
          href: `${base}/download/${tag}/${DESKTOP_PACKAGES[platform].name}`,
        },
        meta: ['Version 0.27.58 (build 1000040)', '1 MB'],
      });
  });

  it('claims an install problem only for a withdrawn macOS release', async () => {
    const card = async (value: Parameters<typeof buildDownloadContent>[2]) =>
      (await buildDownloadContent(null, mobile, value)).options;
    const withdrawn = await card(
      listed({ state: 'withheld', reason: 'withdrawn' })
    );
    expect(withdrawn.macos.meta).toEqual(['Download paused']);
    expect(withdrawn.macos.note).toContain('has an install problem');

    for (const options of [await card(unproven), await card(status)])
      expect(options.macos.note).not.toContain('problem');
  });

  it('says the release data is unreadable instead of promising a download', async () => {
    const { options } = await buildDownloadContent(null, mobile, status);
    for (const [platform, name] of [
      ['macos', 'macOS'],
      ['windows', 'Windows'],
      ['linux', 'Linux'],
    ] as const)
      expect(options[platform]).toMatchObject({
        beta: false,
        meta: ['Release info unavailable'],
        action: options.web.action,
        note: `We couldn't load the latest ${name} release. Try again in a few minutes, or use Tuturuuu in your browser.`,
      });
  });

  it('shows the deployed web version like the other platform cards', async () => {
    const { options } = await buildDownloadContent(null, mobile, status, {
      version: '0.73.0',
      build: 'e4c1644',
    });

    expect(options.web).toMatchObject({
      meta: ['Version 0.73.0 (build e4c1644)', 'Nothing to install'],
      requirements: 'A current version of Chrome, Edge, Firefox, or Safari',
    });
  });
});
