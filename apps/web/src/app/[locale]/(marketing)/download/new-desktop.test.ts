import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { BetaReleaseStatus } from '@/lib/app-release-status';
import { DESKTOP_PACKAGES, parseDesktopRelease } from '@/lib/desktop-downloads';
import { resolvePrimaryPlatform } from '@/lib/download-platform';

vi.mock('server-only', () => ({}));

import { buildDownloadOptions, type Visitor } from './build-download-options';
import { downloadCopy, messages } from './copy';
import { LUMEN_RELEASES_URL } from './lumen';
import {
  type NewDesktopPackage,
  type NewDesktops,
  NO_NEW_DESKTOP,
} from './new-desktop';
import { downloadMain } from './sections';

const releases = 'https://github.com/tutur3u/platform/releases';
const tag = 'desktop-v0.27.59-1000041';
const oldSum = 'a'.repeat(64);
const systems = ['macos', 'windows', 'linux'] as const;
type System = (typeof systems)[number];

const mac: NewDesktopPackage = {
  app: 'Tuturuuu',
  version: '9.8.7',
  build: 90807,
  publishedAt: '2026-12-24T23:30:00Z',
  url: 'https://tuturuuu.com/desktop/download/9.8.7/Tuturuuu-macos-arm64.dmg',
  size: 200 * 1024 * 1024,
  sha256: 'b'.repeat(64),
  minimumOs: '13',
  limits: ['sign_in', 'lumen_data', 'separate_lumen'],
};
const packages: Record<System, NewDesktopPackage> = {
  macos: mac,
  windows: {
    ...mac,
    url: `${releases}/download/desktop-preview-windows/Example.exe`,
    minimumOs: '11',
    limits: ['unsigned'],
  },
  linux: {
    ...mac,
    url: `${releases}/download/desktop-preview-linux/Example.deb`,
    minimumOs: '24.04',
    limits: [],
  },
};
const earlierUrl = (system: System) =>
  `${releases}/download/${tag}/${DESKTOP_PACKAGES[system].name}`;

const release = parseDesktopRelease({
  tag_name: tag,
  draft: false,
  prerelease: true,
  html_url: `${releases}/tag/${tag}`,
  body: `<!-- tuturuuu-desktop-macos-installed {"tag":"${tag}","sha256":"${oldSum}"} -->`,
  assets: Object.values(DESKTOP_PACKAGES).map(({ name }) => ({
    name,
    state: 'uploaded',
    size: 1024 * 1024,
    digest: `sha256:${oldSum}`,
    browser_download_url: `${releases}/download/${tag}/${name}`,
  })),
});

// Every test starts with all systems off, whatever the page ships with.
let apps: NewDesktops = NO_NEW_DESKTOP;
beforeEach(() => {
  apps = NO_NEW_DESKTOP;
});
const turnOn = (...on: System[]) => {
  apps = {
    ...apps,
    ...Object.fromEntries(on.map((system) => [system, packages[system]])),
  };
};

const oldStatus = {
  version: '0.27.59',
  build: 1000041,
  note: null,
  publishedAt: '2026-12-15T22:26:15.464Z',
};
let status: BetaReleaseStatus | null = null;
beforeEach(() => {
  status = null;
});

const optionsFor = (
  visitor: Visitor,
  locale: 'en' | 'vi' = 'en',
  desktop = release
) =>
  buildDownloadOptions(
    downloadCopy(locale),
    desktop,
    {
      ios: { store: null, betaUrl: null },
      android: { store: null, betaUrl: null },
    },
    { ios: null, android: null, desktop: status },
    visitor,
    apps
  );

const page = (visitor: Visitor, locale: 'en' | 'vi' = 'en') =>
  downloadMain({
    locale,
    ...visitor,
    options: optionsFor(visitor, locale),
    newDesktops: apps,
  });

const appleSilicon: Visitor = { detected: 'macos', architecture: 'arm64' };
const unnamedMac: Visitor = { detected: 'macos', architecture: null };
const intelMac: Visitor = { detected: 'macos', architecture: 'x64' };

describe('the switch for the new desktop app', () => {
  it.each(systems)('changes %s and no other system', (system) => {
    const visitor: Visitor = { detected: 'web', architecture: null };
    const before = optionsFor(visitor);
    turnOn(system);
    const after = optionsFor(visitor);
    expect(after[system].action?.href).toBe(packages[system].url);
    for (const other of systems)
      if (other !== system) expect(after[other]).toEqual(before[other]);
  });

  it.each(systems)('keeps the earlier %s app in the details', (system) => {
    turnOn(system);
    const { earlier } = optionsFor({ detected: system, architecture: null })[
      system
    ];
    expect(earlier?.details.links[0]?.href).toBe(earlierUrl(system));
    expect(earlier?.details.sha256).toBe(oldSum);
    const html = page({ detected: system, architecture: null });
    expect(html.lastIndexOf(earlierUrl(system))).toBeGreaterThan(
      html.indexOf('<details class="dl-details">')
    );
  });

  it('offers the new app when the earlier one cannot be read', () => {
    turnOn('macos');
    const { macos } = optionsFor(appleSilicon, 'en', null);
    expect(macos.action?.href).toBe(mac.url);
    expect(macos.earlier).toBeUndefined();
    expect(macos.limits).toContain(
      messages.en.desktop_download.new_desktop.intel
    );
  });
});

describe('the processor of a Mac', () => {
  it.each([
    [appleSilicon, mac.url],
    [unnamedMac, mac.url],
    [intelMac, earlierUrl('macos')],
  ])('leads %o to an app that runs there', (visitor, href) => {
    turnOn('macos');
    const { macos } = optionsFor(visitor);
    expect(macos.action?.href).toBe(href);
    expect(
      resolvePrimaryPlatform(
        'macos',
        ['macos'],
        visitor.architecture,
        macos.architecture
      )
    ).toBe('macos');
  });

  it('never leads an unnamed Windows computer to an ARM package', () => {
    const lead = (architecture: Visitor['architecture']) =>
      resolvePrimaryPlatform('windows', ['windows'], architecture, 'arm64');
    expect(lead(null)).toBe('web');
    expect(lead('x64')).toBe('web');
    expect(lead('arm64')).toBe('windows');
  });
});

describe.each(['en', 'vi'] as const)('the page in %s', (locale) => {
  const copy = messages[locale].desktop_download;

  it('shows nothing of the new app while it is off', () => {
    for (const visitor of [appleSilicon, unnamedMac, intelMac]) {
      const html = page(visitor, locale);
      for (const text of [
        copy.new_desktop.limits_title,
        copy.new_desktop.limits.sign_in,
        copy.new_desktop.replaces,
        copy.new_desktop.keep_earlier,
        copy.new_desktop.previous,
        copy.new_desktop.limits.lumen_data,
        copy.new_desktop.intel,
        copy.earlier_app.replace('{platform}', copy.macos.name),
        copy.download_earlier,
        copy.intro_plain,
        copy.lumen.already,
        'dl-limits',
        '/desktop/download/',
      ])
        expect(html).not.toContain(text);
      expect(html).toContain(earlierUrl('macos'));
      expect(html).toContain('dl-card dl-lumen');
    }
  });

  it('says what to know beside the button and in the details', () => {
    turnOn('macos');
    const html = page(unnamedMac, locale);
    const details = html.slice(html.indexOf('<details class="dl-details">'));
    const lead = html.slice(
      html.indexOf('<div class="pick" data-platform="macos">'),
      html.indexOf('<div class="dl-art"')
    );
    for (const text of [
      mac.url,
      '9.8.7',
      '200 MB',
      copy.new_desktop.limits.sign_in,
      copy.new_desktop.replaces,
      copy.new_desktop.intel_earlier,
      copy.new_desktop.limits.lumen_data,
    ]) {
      expect(lead).toContain(text);
      expect(details.includes(text)).toBe(text !== mac.url);
    }
    expect(lead).not.toContain(copy.new_desktop.limits.separate_lumen);
    expect(details).toContain(copy.new_desktop.limits.separate_lumen);
    expect(html).toContain(mac.sha256);
  });

  it('keeps the earlier app easy to find for people with an account', () => {
    turnOn('macos');
    const lead = (html: string) =>
      html.slice(
        html.indexOf('<div class="pick" data-platform="macos">'),
        html.indexOf('<div class="dl-art"')
      );
    const html = lead(page(unnamedMac, locale));
    expect(html).toContain(copy.new_desktop.previous);
    expect(html).toContain(copy.new_desktop.keep_earlier);
    expect(html).toContain(earlierUrl('macos'));
    apps = { ...apps, macos: { ...mac, limits: [] } };
    const signedIn = lead(page(unnamedMac, locale));
    expect(signedIn).not.toContain(copy.new_desktop.previous);
    expect(signedIn).not.toContain(copy.new_desktop.keep_earlier);
    expect(signedIn).not.toContain(earlierUrl('macos'));
  });

  const versions = (html: string) => {
    const lead = html.slice(
      html.indexOf('<div class="pick" data-platform="macos">'),
      html.indexOf('<div class="dl-art"')
    );
    return Array.from(
      lead.matchAll(/<p class="dl-version">(.*?)<\/p>/g),
      ([, text]) => text?.replace(/<[^>]+>/g, '')
    );
  };
  const [build, newDate, oldDate] = {
    en: ['build', 'December 24, 2026', 'December 15, 2026'],
    vi: ['bản dựng', '24 tháng 12, 2026', '15 tháng 12, 2026'],
  }[locale];
  const old = copy.version_build
    .replace('{version}', '0.27.59')
    .replace('{build}', '1000041');

  it('names version, build and date beside both Mac downloads', () => {
    status = oldStatus;
    expect(versions(page(unnamedMac, locale))).toEqual([`${old} · ${oldDate}`]);
    turnOn('macos');
    expect(versions(page(unnamedMac, locale))).toEqual([
      `Tuturuuu 9.8.7 (${build} 90807) · ${newDate}`,
      `${old} · ${oldDate}`,
    ]);
  });

  it('leaves out what a release does not name', () => {
    // The date belongs to another build.
    status = { ...oldStatus, build: 1000042 };
    apps = {
      ...apps,
      macos: { ...mac, build: undefined, publishedAt: undefined },
    };
    const html = page(unnamedMac, locale);
    expect(versions(html)).toEqual(['Tuturuuu 9.8.7', old]);
    expect(html).toContain(mac.url);
  });

  it('promises sync only while every offered app can sign in', () => {
    expect(page(unnamedMac, locale)).toContain(`>${copy.intro}<`);
    turnOn('windows');
    expect(page(unnamedMac, locale)).toContain(`>${copy.intro}<`);
    turnOn('macos');
    expect(page(unnamedMac, locale)).toContain(`>${copy.intro_plain}<`);
  });

  it('turns the Lumen card into a link only with the Mac app', () => {
    turnOn('windows', 'linux');
    expect(page(unnamedMac, locale)).toContain('dl-card dl-lumen');
    turnOn('macos');
    const html = page(unnamedMac, locale);
    expect(html).not.toContain('dl-card dl-lumen');
    // Links from Lumen and the changelog lead to these two places.
    for (const part of [
      'id="lumen"',
      'id="lumen-title"',
      copy.lumen.already,
      '/lumen/download/latest/Lumen-macos-arm64.dmg',
      LUMEN_RELEASES_URL.replace('&', '&amp;'),
      copy.lumen.tar_note,
    ])
      expect(html).toContain(part);
  });
});
