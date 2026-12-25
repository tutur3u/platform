import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { BetaReleaseStatus } from '@/lib/app-release-status';
import { DESKTOP_PACKAGES, parseDesktopRelease } from '@/lib/desktop-downloads';
import { resolvePrimaryPlatform } from '@/lib/download-platform';

vi.mock('server-only', () => ({}));

import { buildDownloadOptions, type Visitor } from './build-download-options';
import { downloadCopy, messages } from './copy';
import { LUMEN_RELEASES_URL } from './lumen';
import {
  LUMEN_COPY_SINCE,
  LUMEN_SERVERS_SINCE,
  limitsOf,
  NEW_DESKTOP,
  type NewDesktopPackage,
  type NewDesktops,
  NO_NEW_DESKTOP,
  systemFor,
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
  limits: [
    'lumen_tar',
    'sign_in',
    'lumen_data',
    'lumen_link',
    'lumen_keep',
    'lumen_cloud',
  ],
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
const intel: NewDesktopPackage = {
  ...mac,
  version: '9.9.0',
  build: 90900,
  url: 'https://tuturuuu.com/desktop/download/9.9.0/Tuturuuu-macos-x64.dmg',
  sha256: 'c'.repeat(64),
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
      html.indexOf('<details class="dl-fold dl-details">')
    );
  });

  it('offers the new app when the earlier one cannot be read', () => {
    turnOn('macos');
    const { macos } = optionsFor(appleSilicon, 'en', null);
    expect(macos.action?.href).toBe(mac.url);
    expect(macos.earlier).toBeUndefined();
    expect(macos.otherwise).toMatchObject([
      { action: { href: '/login' }, version: undefined },
    ]);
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

  it.each([
    [appleSilicon, mac.url],
    [unnamedMac, mac.url],
    [intelMac, intel.url],
  ])('leads %o to its own app once both are offered', (visitor, href) => {
    apps = { ...apps, macos: mac, macosIntel: intel };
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

  it('offers the Intel app only to an Intel Mac while it is alone', () => {
    apps = { ...apps, macosIntel: intel };
    expect(optionsFor(intelMac).macos.action?.href).toBe(intel.url);
    for (const visitor of [appleSilicon, unnamedMac])
      expect(optionsFor(visitor).macos.action?.href).toBe(earlierUrl('macos'));
  });

  it('has no new app for other processors', () => {
    expect(systemFor('macos', 'other')).toBeNull();
    expect(systemFor('windows', 'arm64')).toBeNull();
    expect(systemFor('linux', 'arm64')).toBeNull();
    expect(systemFor('linux', null)).toBe('linux');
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
        copy.new_desktop.good_to_know,
        copy.new_desktop.google_sign_in_coming,
        copy.new_desktop.no_account,
        copy.new_desktop.replaces,
        copy.new_desktop.replaces_older,
        copy.new_desktop.lumen_copy,
        copy.new_desktop.lumen_models,
        copy.new_desktop.sign_in_or_intel,
        copy.new_desktop.lumen_data,
        copy.new_desktop.lumen_link,
        copy.new_desktop.lumen_keep,
        copy.new_desktop.lumen_cloud,
        copy.new_desktop.lumen_samples,
        copy.new_desktop.lumen_servers,
        copy.new_desktop.password_store,
        copy.new_desktop.lumen_tar,
        copy.new_desktop.intel,
        copy.new_desktop.get_intel,
        copy.new_desktop.sign_in,
        copy.earlier_app.replace('{platform}', copy.macos.name),
        copy.download_earlier,
        copy.intro_plain,
        copy.lumen.already,
        '/desktop/download/',
      ])
        expect(html).not.toContain(text);
      expect(html).toContain(earlierUrl('macos'));
      expect(html).toContain('dl-card dl-lumen');
    }
  });

  const lead = (html: string) =>
    html.slice(
      html.indexOf('<div class="pick" data-platform="macos">'),
      html.indexOf('<div class="dl-art"')
    );

  it('says little beside the button and folds the rest', () => {
    turnOn('macos');
    const html = page(unnamedMac, locale);
    const [open = '', folded = ''] = lead(html).split(
      '<details class="dl-fold">'
    );
    for (const text of [
      mac.url,
      '200 MB',
      copy.new_desktop.no_account,
      copy.new_desktop.google_sign_in_coming,
      copy.new_desktop.lumen_tar,
      copy.new_desktop.lumen_link,
    ])
      expect(open).toContain(text);
    for (const text of [
      copy.new_desktop.good_to_know,
      copy.new_desktop.replaces,
      copy.new_desktop.lumen_data,
      copy.new_desktop.lumen_keep,
      copy.new_desktop.lumen_cloud,
    ]) {
      expect(open).not.toContain(text);
      expect(folded).toContain(text);
    }
    expect(html).toContain(mac.sha256);
  });

  it('shows a warning outside the fold', () => {
    turnOn('windows');
    const { windows } = optionsFor(
      { detected: 'windows', architecture: 'x64' },
      locale
    );
    expect(windows.warnings).toEqual([copy.windows.unsigned]);
    expect(windows.details?.note).toContain(copy.windows.unsigned);
    expect(
      page({ detected: 'windows', architecture: 'x64' }, locale)
    ).toContain(`<p class="dl-warn">${copy.windows.unsigned}</p>`);
  });

  it('leads to the earlier app for an account or an Intel Mac', () => {
    turnOn('macos');
    const html = lead(page(unnamedMac, locale));
    expect(html).toContain(copy.new_desktop.sign_in_or_intel);
    expect(html).toContain(earlierUrl('macos'));
    expect(html).toContain(` · 0.27.59 (${build} 1000041)</span></p>`);
    apps = { ...apps, macos: { ...mac, limits: [] } };
    const signedIn = lead(page(unnamedMac, locale));
    expect(signedIn).not.toContain(copy.new_desktop.no_account);
    expect(signedIn).not.toContain(copy.new_desktop.google_sign_in_coming);
    expect(signedIn).not.toContain(copy.new_desktop.sign_in_or_intel);
    expect(signedIn).toContain(copy.new_desktop.intel);
    expect(signedIn).toContain(earlierUrl('macos'));
  });

  it('links the Intel app beside the one for Apple silicon', () => {
    apps = { ...apps, macos: mac, macosIntel: intel };
    const html = page(unnamedMac, locale);
    const links = lead(html).match(/<p class="dl-other">.*?<\/p>/g) ?? [];
    expect(links).toHaveLength(2);
    expect(links[0]).toContain(copy.new_desktop.sign_in);
    expect(links[0]).toContain(earlierUrl('macos'));
    expect(links[0]).toContain(` · 0.27.59 (${build} 1000041)`);
    expect(links[1]).toContain(copy.new_desktop.intel);
    expect(links[1]).toContain(copy.new_desktop.get_intel);
    expect(links[1]).toContain(intel.url);
    expect(links[1]).toContain(` · 9.9.0 (${build} 90900)`);
    expect(lead(html)).not.toContain(copy.new_desktop.sign_in_or_intel);
    // Both checksums stand in the details, each with its own version.
    const details = plain(html.slice(html.indexOf('dl-details')));
    for (const text of [
      `Tuturuuu 9.8.7 (${build} 90807)`,
      mac.sha256,
      'macOS (Intel)',
      `Tuturuuu 9.9.0 (${build} 90900)`,
      intel.sha256,
      oldSum,
    ])
      expect(details).toContain(text);
  });

  it('names the lowest macOS version of the Intel app', () => {
    const lowest = (version: string) =>
      copy.macos.requirements.replace('{version}', version);
    apps = { ...apps, macos: mac, macosIntel: intel };
    expect(lead(page(unnamedMac, locale))).not.toContain(` · ${lowest('13')}<`);
    apps = { ...apps, macosIntel: { ...intel, minimumOs: '15' } };
    const html = page(unnamedMac, locale);
    expect(lead(html)).toContain(
      ` · 9.9.0 (${build} 90900) · ${lowest('15')}</span>`
    );
    expect(html.slice(html.indexOf('dl-details'))).toContain(
      copy.new_desktop.intel_processor.replace('{version}', '15')
    );
  });

  it('gives an Intel Mac its own version and requirements', () => {
    apps = { ...apps, macos: mac, macosIntel: intel };
    const html = page(intelMac, locale);
    expect(versions(html)).toEqual([
      `Tuturuuu 9.9.0 (${build} 90900) · ${newDate}`,
    ]);
    expect(lead(html)).toContain(
      copy.new_desktop.intel_processor.replace('{version}', '13')
    );
    expect(lead(html)).not.toContain(copy.new_desktop.intel);
    expect(lead(html)).toContain(copy.new_desktop.sign_in);
    expect(html).toContain('macOS (Apple silicon)');
  });

  it.each([
    [
      'macos',
      '1.0.0',
      [
        'lumen_tar',
        'no_account',
        'google_sign_in_coming',
        'replaces',
        'lumen_data',
        'lumen_link',
        'lumen_keep',
        'lumen_cloud',
      ],
    ],
    [
      'macos',
      '1.0.1',
      [
        'lumen_tar',
        'no_account',
        'google_sign_in_coming',
        'replaces',
        'lumen_data',
        'lumen_link',
        'lumen_keep',
        'lumen_cloud',
      ],
    ],
    [
      'macos',
      LUMEN_COPY_SINCE,
      [
        'lumen_tar',
        'lumen_servers',
        'no_account',
        'google_sign_in_coming',
        'replaces_older',
        'lumen_data',
        'lumen_copy',
        'lumen_models',
        'lumen_cloud',
      ],
    ],
    [
      'macosIntel',
      LUMEN_COPY_SINCE,
      [
        'lumen_tar',
        'no_account',
        'replaces',
        'lumen_data',
        'lumen_link',
        'lumen_cloud',
      ],
    ],
    ['windows', LUMEN_COPY_SINCE, ['lumen_samples', 'no_account']],
    [
      'linux',
      LUMEN_COPY_SINCE,
      ['lumen_samples', 'no_account', 'password_store'],
    ],
  ] as const)(
    'says for %s %s only what is true there',
    (system, version, expected) => {
      const detected = system === 'macosIntel' ? 'macos' : system;
      const architecture = system === 'macos' ? 'arm64' : 'x64';
      const item = NEW_DESKTOP[system];
      const limits = item ? limitsOf(item, version) : [];
      apps = { ...apps, [system]: { ...packages[detected], version, limits } };
      const html = page({ detected, architecture }, locale);
      const said = (
        [
          'lumen_tar',
          'lumen_servers',
          'lumen_samples',
          'no_account',
          'google_sign_in_coming',
          'replaces',
          'replaces_older',
          'lumen_data',
          'lumen_link',
          'lumen_keep',
          'lumen_copy',
          'lumen_models',
          'lumen_cloud',
          'password_store',
        ] as const
      ).filter((key) => html.includes(copy.new_desktop[key]));
      expect(said).toEqual(expected);
      expect(
        html.includes(`<p class="dl-warn">${copy.windows.unsigned}</p>`)
      ).toBe(system === 'windows');
      expect(
        html.includes(
          `<p class="dl-warn">${copy.new_desktop.lumen_servers}</p>`
        )
      ).toBe(system === 'macos' && version === LUMEN_SERVERS_SINCE);
      expect(
        html.includes(`<p class="dl-warn">${copy.new_desktop.lumen_link}</p>`)
      ).toBe(
        (system === 'macos' && version !== LUMEN_SERVERS_SINCE) ||
          system === 'macosIntel'
      );
    }
  );

  it('says beside the version which one is a beta', () => {
    const shown = (system: System) => {
      const limits = NEW_DESKTOP[system]?.limits ?? [];
      apps = { ...apps, [system]: { ...packages[system], limits } };
      const option = optionsFor(
        { detected: system, architecture: null },
        locale
      )[system];
      expect(option.details?.version).toBe(option.release?.label);
      return option.release?.label;
    };
    expect(shown('macos')).toBe(`Tuturuuu 9.8.7 (${build} 90807)`);
    for (const system of ['windows', 'linux'] as const)
      expect(shown(system)).toBe(`Tuturuuu 9.8.7 beta (${build} 90807)`);
  });

  it('shows outside the fold that Lumen keeps nothing', () => {
    const item = { ...packages.linux, limits: NEW_DESKTOP.linux?.limits ?? [] };
    apps = { ...apps, linux: item };
    const html = page({ detected: 'linux', architecture: 'x64' }, locale);
    const [open = '', folded = ''] = html
      .slice(0, html.indexOf('<div class="dl-art"'))
      .split('<details class="dl-fold">');
    expect(open).toContain(copy.new_desktop.lumen_samples);
    expect(open).not.toContain(copy.new_desktop.password_store);
    expect(folded).toContain(copy.new_desktop.password_store);
  });

  it('leads to the earlier Windows and Linux apps for an account', () => {
    apps = {
      ...apps,
      windows: { ...packages.windows, limits: ['sign_in'] },
      linux: { ...packages.linux, limits: ['sign_in'] },
    };
    for (const system of ['windows', 'linux'] as const) {
      const { otherwise } = optionsFor(
        { detected: system, architecture: 'x64' },
        locale
      )[system];
      expect(otherwise).toMatchObject([
        {
          question: copy.new_desktop.sign_in,
          action: { href: earlierUrl(system) },
        },
      ]);
    }
  });

  const plain = (html: string) => html.split(/<[^>]+>/).join('');
  const versions = (html: string) =>
    Array.from(
      lead(html).matchAll(/<p class="dl-version">(.*?)<\/p>/g),
      ([, text = '']) => plain(text)
    );
  const [build, newDate, oldDate] = {
    en: ['build', 'December 24, 2026', 'December 15, 2026'],
    vi: ['bản dựng', '24 tháng 12, 2026', '15 tháng 12, 2026'],
  }[locale];
  const old = copy.version_build
    .replace('{version}', '0.27.59')
    .replace('{build}', '1000041');

  it('names version, build and date of both Mac downloads', () => {
    status = oldStatus;
    expect(versions(page(unnamedMac, locale))).toEqual([`${old} · ${oldDate}`]);
    turnOn('macos');
    expect(versions(page(unnamedMac, locale))).toEqual([
      `Tuturuuu 9.8.7 (${build} 90807) · ${newDate}`,
    ]);
    // The date of the earlier app stands in the details, beside its link.
    const html = page(unnamedMac, locale);
    expect(lead(html)).not.toContain(oldDate);
    expect(plain(html)).toContain(`${old} · ${oldDate} · 1 MB`);
  });

  it('leaves out what a release does not name', () => {
    // The date belongs to another build.
    status = { ...oldStatus, build: 1000042 };
    apps = {
      ...apps,
      macos: { ...mac, build: undefined, publishedAt: undefined },
    };
    const html = page(unnamedMac, locale);
    expect(versions(html)).toEqual(['Tuturuuu 9.8.7']);
    expect(html).not.toContain(oldDate);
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
      LUMEN_RELEASES_URL.replaceAll('&', '&amp;'),
      copy.lumen.tar_note,
    ])
      expect(html).toContain(part);
  });
});
