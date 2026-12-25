import { afterEach, describe, expect, it, vi } from 'vitest';
import { DESKTOP_PACKAGES, parseDesktopRelease } from '@/lib/desktop-downloads';
import { resolvePrimaryPlatform } from '@/lib/download-platform';

vi.mock('server-only', () => ({}));

import { buildDownloadOptions, type Visitor } from './build-download-options';
import { downloadCopy, messages } from './copy';
import { LUMEN_RELEASES_URL } from './lumen';
import { NEW_DESKTOP, type NewDesktopPackage } from './new-desktop';
import { downloadMain } from './sections';

const shipped = { ...NEW_DESKTOP };
const releases = 'https://github.com/tutur3u/platform/releases';
const tag = 'desktop-v0.27.59-1000041';
const oldSum = 'a'.repeat(64);
const systems = ['macos', 'windows', 'linux'] as const;
type System = (typeof systems)[number];

const mac: NewDesktopPackage = {
  app: 'Tuturuuu (Nightly)',
  version: '9.8.7',
  url: `${releases}/download/desktop-preview-mac/Example.dmg`,
  size: 200 * 1024 * 1024,
  sha256: 'b'.repeat(64),
  architecture: 'arm64',
  minimumOs: '13',
  limits: ['early', 'sign_in'],
};
const packages: Record<System, NewDesktopPackage> = {
  macos: mac,
  windows: {
    ...mac,
    url: `${releases}/download/desktop-preview-windows/Example.exe`,
    architecture: 'x64',
    minimumOs: '11',
    limits: ['unsigned'],
  },
  linux: {
    ...mac,
    url: `${releases}/download/desktop-preview-linux/Example.deb`,
    architecture: 'x64',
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

const turnOn = (...on: System[]) =>
  Object.assign(
    NEW_DESKTOP,
    Object.fromEntries(on.map((system) => [system, packages[system]]))
  );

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
    { ios: null, android: null, desktop: null },
    visitor
  );

const page = (visitor: Visitor, locale: 'en' | 'vi' = 'en') =>
  downloadMain({ locale, ...visitor, options: optionsFor(visitor, locale) });

const appleSilicon: Visitor = { detected: 'macos', architecture: 'arm64' };
const unnamedMac: Visitor = { detected: 'macos', architecture: null };
const intelMac: Visitor = { detected: 'macos', architecture: 'x64' };

afterEach(() => {
  Object.assign(NEW_DESKTOP, shipped);
});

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
    expect(html.indexOf(earlierUrl(system))).toBeGreaterThan(
      html.indexOf('<details class="dl-details">')
    );
  });

  it('offers the new app when the earlier one cannot be read', () => {
    turnOn('macos');
    const { macos } = optionsFor(appleSilicon, 'en', null);
    expect(macos.action?.href).toBe(mac.url);
    expect(macos.earlier).toBeUndefined();
    expect(macos.limits?.[0]).toBe(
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

  it('says the version, the size and what is missing beside the button', () => {
    turnOn('macos');
    const html = page(unnamedMac, locale);
    const lead = html.slice(
      html.indexOf('<div class="pick" data-platform="macos">'),
      html.indexOf('<div class="dl-art"')
    );
    for (const text of [
      mac.url,
      '9.8.7',
      '200 MB',
      copy.new_desktop.limits.early,
      copy.new_desktop.limits.sign_in,
      copy.new_desktop.intel_earlier.replace('{details}', copy.details),
    ])
      expect(lead).toContain(text);
    expect(lead).not.toContain(copy.new_desktop.limits.lumen_data);
    expect(html).toContain(mac.sha256);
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

it('ships only packages the page can stand behind', () => {
  for (const item of Object.values(shipped)) {
    if (!item) continue;
    expect(item.version).toMatch(/^\d+\.\d+\.\d+$/);
    expect(item.sha256).toMatch(/^[a-f0-9]{64}$/);
    expect(item.size).toBeGreaterThan(1024 * 1024);
  }
});
