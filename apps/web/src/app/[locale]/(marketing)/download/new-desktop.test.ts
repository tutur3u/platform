// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DESKTOP_PACKAGES, parseDesktopRelease } from '@/lib/desktop-downloads';
import { resolvePrimaryPlatform } from '@/lib/download-platform';

vi.mock('server-only', () => ({}));

import { buildDownloadOptions, type Visitor } from './build-download-options';
import { downloadCopy, messages } from './copy';
import { LUMEN_MAC_URL, LUMEN_RELEASES_URL } from './lumen';
import {
  limitsOf,
  NEW_DESKTOP,
  type NewDesktopPackage,
  type NewDesktops,
  NO_NEW_DESKTOP,
  parseNewest,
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
    'no_account',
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
    visitor,
    apps
  );

const page = (visitor: Visitor, locale: 'en' | 'vi' = 'en') =>
  downloadMain({
    locale,
    ...visitor,
    options: optionsFor(visitor, locale),
  });

const appleSilicon: Visitor = { detected: 'macos', architecture: 'arm64' };
const unnamedMac: Visitor = { detected: 'macos', architecture: null };
const intelMac: Visitor = { detected: 'macos', architecture: 'x64' };

/** The page as a visitor gets it, in parts. */
const read = (visitor: Visitor, locale: 'en' | 'vi' = 'en') => {
  const main = new DOMParser()
    .parseFromString(
      page(visitor, locale).replaceAll('&nbsp;', ' '),
      'text/html'
    )
    .querySelector('main')!;
  const texts = (selector: string) =>
    Array.from(main.querySelectorAll(selector), (el) => el.textContent ?? '');
  const hrefs = (selector: string) =>
    Array.from(main.querySelectorAll(selector), (el) =>
      el.getAttribute('href')
    );
  const pick = `.pick[data-platform=${main.dataset.primary}]`;
  return { main, texts, hrefs, pick };
};

describe('the switch for the new desktop app', () => {
  it.each(systems)('changes %s and no other system', (system) => {
    const visitor: Visitor = { detected: 'web', architecture: null };
    const earlier = optionsFor(visitor);
    turnOn(system);
    const after = optionsFor(visitor);
    expect(after[system].action?.href).toBe(packages[system].url);
    for (const other of systems)
      if (other !== system) expect(after[other]).toEqual(earlier[other]);
  });

  it.each(systems)('keeps a link to the earlier %s app', (system) => {
    turnOn(system);
    const { main, hrefs } = read({ detected: system, architecture: null });
    const place = system === 'macos' ? '.dl-row' : '.dl-fold';
    expect(hrefs(`${place} a`)).toContain(earlierUrl(system));
    expect(main.textContent).toContain(oldSum);
  });

  it('keeps that link when both Mac apps are new', () => {
    apps = { ...apps, macos: mac, macosIntel: intel };
    const { hrefs, texts } = read(unnamedMac);
    expect(hrefs('.dl-row a')).not.toContain(earlierUrl('macos'));
    expect(hrefs('.dl-fold a')).toContain(earlierUrl('macos'));
    expect(texts('.dl-fold .dl-sum')).toEqual(
      expect.arrayContaining([mac.sha256, intel.sha256, oldSum])
    );
  });

  it('offers the new app when the earlier one cannot be read', () => {
    turnOn('macos');
    const { macos } = optionsFor(appleSilicon, 'en', null);
    expect(macos.action?.href).toBe(mac.url);
    expect(macos.otherMac).toMatchObject({
      name: 'Intel Mac',
      action: { href: '/login' },
      missing: { label: 'Release info unavailable' },
    });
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
  const app = copy.new_desktop;
  const own = (text: string, version: string) =>
    text.replace('{version}', version);
  const tar = (version: string) => own(app.lumen_tar, version);
  const sentences = [
    'native_update',
    'native_gaps',
    'native_replaces',
    'native_research_export',
    'native_memories',
    'native_ai_keys',
    'lumen_tar',
    'lumen_samples',
    'lumen_link',
    'lumen_keep',
    'replaces',
    'lumen_data',
    'lumen_cloud',
    'password_store',
    'password_store_required',
    'lumen_link_computer',
    'earlier_beta',
    'no_lumen',
    'no_ai_keys',
    'no_updates',
    'no_tar_export',
    'memories_read_only',
  ] as const;

  it('shows nothing of the new app while it is off', () => {
    for (const visitor of [appleSilicon, unnamedMac, intelMac]) {
      const { main, hrefs, texts, pick } = read(visitor, locale);
      for (const text of [
        ...sentences.map((key) =>
          key === 'lumen_tar' ? tar(mac.version) : app[key]
        ),
        app.intel_mac,
        copy.known_issues,
        copy.lead.no_account,
        copy.sign_in.title,
        copy.download_earlier,
      ])
        expect(main.textContent).not.toContain(text);
      expect(hrefs('a').join()).not.toContain('/desktop/download/');
      expect(hrefs(`${pick} a.btn`)).toEqual([earlierUrl('macos')]);
      expect(texts(`${pick} .lead`)).toEqual([copy.lead.macos]);
      expect(texts('.dl-row h4').slice(0, 3)).toEqual([
        'Mac',
        'Windows',
        'Linux',
      ]);
    }
  });

  it('says five things on the first screen', () => {
    turnOn('macos');
    const { main, texts, pick } = read(unnamedMac, locale);
    const issues = copy.known_issues_in.replace('{version}', '9.8.7');
    expect(texts('.hero h1')).toEqual([copy.title]);
    expect(texts(`${pick} p`)).toEqual([
      `${copy.lead.macos} ${copy.lead.no_account}`,
      `9.8.7 · 200 MB · ${app.apple_silicon.replace('{version}', '13')}`,
    ]);
    expect(texts(`${pick} a`)).toEqual([
      expect.stringContaining(copy.download_for.replace('{platform}', 'Mac')),
      app.intel_and_devices,
      issues,
    ]);
    expect(main.querySelector('.hero details')).toBeNull();
    // The list below keeps its own name, and so does the link elsewhere.
    expect(texts('#devices-title')).toEqual([copy.other_devices]);
    for (const visitor of [
      intelMac,
      { detected: 'windows', architecture: 'x64' } as const,
    ]) {
      const other = read(visitor, locale);
      expect(other.texts(`${other.pick} .dl-ways a`)[0]).toBe(
        copy.other_devices
      );
    }
  });

  it('keeps a number and its unit or system on one line', () => {
    turnOn('macos');
    const html = page(unnamedMac, locale);
    for (const kept of ['200&nbsp;MB', 'macOS&nbsp;13', 'Windows&nbsp;10'])
      expect(html).toContain(kept);
    expect(html).not.toContain('&amp;nbsp;');
    expect(html).not.toMatch(
      /\d [MG]B\b|(?:Windows|macOS|iPadOS|Android|Ubuntu) \d/
    );
  });

  it('promises use without an account only while the sign-in isn’t complete', () => {
    apps = { ...apps, macos: { ...mac, limits: [] } };
    const { main, texts, pick } = read(unnamedMac, locale);
    expect(texts(`${pick} .lead`)).toEqual([copy.lead.macos]);
    expect(main.textContent).not.toContain(copy.sign_in.title);
    // Without a warning there is no list and no link to one.
    expect(main.querySelector('#before-macos')).toBeNull();
    expect(main.querySelector('a[href="#before-macos"]')).toBeNull();
  });

  it('says what is missing for signing in, and where it works', () => {
    turnOn('macos');
    const missing = copy.sign_in.mac;
    expect(read(unnamedMac, locale).texts('.dl-one')[0]).toBe(
      `${copy.sign_in.title}${missing}${copy.sign_in.browser}`
    );
    expect(read(intelMac, locale).main.textContent).not.toContain(missing);
  });

  it('shows what to read before installing without a click', () => {
    turnOn('macos');
    const { main, texts, hrefs } = read(unnamedMac, locale);
    const issues = copy.known_issues_in.replace('{version}', '9.8.7');
    const [first, windows] = main.querySelectorAll('.dl-group');
    expect(first!.closest('details')).toBeNull();
    expect(first!.id).toBe('before-macos');
    expect(texts('#before-macos h3')).toEqual([`Mac · ${issues}`]);
    // A warning about losing data stands first and in bold.
    expect(texts('#before-macos p')).toEqual([
      tar(mac.version),
      app.lumen_link,
    ]);
    expect(texts('#before-macos strong')).toEqual([tar(mac.version)]);
    expect(windows!.id).toBe('before-windows');
    expect(texts('#before-windows .dl-sum')).toEqual([oldSum]);
    // Every file with a warning leads to it, in the list too.
    expect(hrefs('.dl-row .link')).toEqual([
      '#before-macos',
      '#before-windows',
    ]);
    expect(read(intelMac, locale).hrefs('.dl-row .link')).toContain(
      '#before-macos'
    );
  });

  it("starts that list with the visitor's own system", () => {
    turnOn('macos');
    const { main } = read({ detected: 'windows', architecture: 'x64' }, locale);
    expect(
      Array.from(main.querySelectorAll('.dl-group'), ({ id }) => id)
    ).toEqual(['before-windows', 'before-macos']);
  });

  it('gives the other kind of Mac its own row', () => {
    turnOn('macos');
    const names = (visitor: Visitor) =>
      read(visitor, locale).texts('.dl-row h4').slice(0, 2);
    expect(names(unnamedMac)).toEqual(['Mac', app.intel_mac]);
    expect(names(intelMac)).toEqual([app.intel_mac, 'Mac']);
    for (const [visitor, other] of [
      [unnamedMac, earlierUrl('macos')],
      [intelMac, mac.url],
    ] as const) {
      const { main, hrefs } = read(visitor, locale);
      // The styles hide the row that names the visitor's own system.
      const rows = main.querySelectorAll('.dl-row');
      expect(rows[0]!.getAttribute('data-platform')).toBe('macos');
      expect(rows[1]!.hasAttribute('data-platform')).toBe(false);
      expect(hrefs('.dl-row:not([data-platform]) a.btn')).toEqual([other]);
    }
  });

  it('names version and requirements of both Mac apps', () => {
    apps = {
      ...apps,
      macos: mac,
      macosIntel: { ...intel, minimumOs: '15' },
    };
    const apple = `9.8.7 · 200 MB · ${app.apple_silicon.replace('{version}', '13')}`;
    const other = `9.9.0 · 200 MB · ${app.intel_processor.replace('{version}', '15')}`;
    const facts = (visitor: Visitor) =>
      read(visitor, locale).texts('.dl-row h4+p').slice(0, 2);
    expect(facts(unnamedMac)).toEqual([apple, other]);
    expect(facts(intelMac)).toEqual([other, apple]);
  });

  it.each([appleSilicon, unnamedMac, intelMac])(
    'puts the installer after the native limitations for %o',
    (visitor) => {
      const item = NEW_DESKTOP.macos!;
      for (const version of ['1.1.0', '1.1.1', '1.1.2']) {
        const isFirst = version !== '1.1.2';
        apps = {
          ...apps,
          macos: { ...mac, version, limits: limitsOf(item, version) },
        };
        const { main, hrefs } = read(visitor, locale);
        expect(hrefs('a')).toContain('#before-macos');
        expect(hrefs('a').filter((href) => href === mac.url)).toHaveLength(1);
        const note = main.querySelector('#before-macos')!;
        const link = note.querySelector('a')!;
        expect(link.getAttribute('href')).toBe(mac.url);
        const preceding = note.cloneNode(true) as Element;
        preceding.querySelector('.dl-links')!.remove();
        const tarWarning = isFirst
          ? own(app.native_research_export, version)
          : tar(version);
        expect(note.textContent).not.toContain(
          isFirst ? tar(version) : own(app.native_research_export, version)
        );
        if (!isFirst) {
          for (const text of [app.native_memories, app.native_ai_keys])
            expect(note.textContent).not.toContain(own(text, version));
        }
        for (const text of [
          tarWarning,
          ...(isFirst
            ? [app.native_memories, app.native_ai_keys].map((text) =>
                own(text, version)
              )
            : []),
          app.native_gaps,
          app.native_details,
          app.native_library,
        ]) {
          expect(preceding.textContent).toContain(text);
          expect(note.textContent!.indexOf(text)).toBeLessThan(
            note.textContent!.indexOf(link.textContent!)
          );
        }
      }
    }
  );

  const restorePath = '/desktop/download/1.0.0/Tuturuuu-macos-arm64.dmg';
  it.each(['1.0.0', '1.1.0', '1.1.1', '1.1.2'])(
    'offers a separate Apple silicon restore download only for 1.1.0 and 1.1.1 (Stable %s)',
    (version) => {
      const offer = parseNewest('macos', {
        name: 'Tuturuuu',
        processor: 'arm64',
        macos: '13.0',
        version,
        files: {
          image: {
            name: 'Tuturuuu-macos-arm64.dmg',
            sha256: mac.sha256,
            size: mac.size,
          },
        },
      })!;
      apps = {
        ...apps,
        macos: {
          ...offer,
          limits: limitsOf(NEW_DESKTOP.macos!, version),
        },
      };
      const { main, hrefs } = read(appleSilicon, locale);
      if (!['1.1.0', '1.1.1'].includes(version)) {
        expect(hrefs('a')).not.toContain(restorePath);
        expect(main.textContent).not.toContain(
          own(app.native_restore, version)
        );
        expect(main.textContent).not.toContain(app.native_restore_download);
        return;
      }
      const note = main.querySelector('#before-macos')!;
      expect(hrefs('a').filter((href) => href === restorePath)).toHaveLength(1);
      const steps10 =
        version === '1.1.1'
          ? app.native_restore_first
          : own(app.native_restore, version);
      const restore = note.querySelector(`a[href="${restorePath}"]`)!;
      expect(restore.textContent).toBe(app.native_restore_download);
      const steps =
        restore.parentElement?.previousElementSibling?.textContent ?? '';
      expect(steps).toBe(steps10);
      // These are the desktop app's own menu names and warning, in order.
      const inApp = {
        en: /File → Go back to a copy → Newest copy for 1\.0\. This copy excludes later changes\. Then reinstall 1\.0\.0\.$/,
        vi: /Tệp → Quay về bản sao trước → Bản mới nhất mở được bằng 1\.0\. Bản sao không có các thay đổi về sau\. Sau đó, cài lại bản 1\.0\.0\.$/,
      };
      expect(steps).toMatch(inApp[locale]);
    }
  );

  const previousPath = '/desktop/download/1.1.0/Tuturuuu-macos-arm64.dmg';
  it.each(['1.1.0', '1.1.1', '1.1.2'])(
    'tells people on 1.1.0 how to update and go back only for 1.1.1 (Stable %s)',
    (version) => {
      const limits = limitsOf(NEW_DESKTOP.macos!, version);
      apps = { ...apps, macos: { ...mac, version, limits } };
      const { main, hrefs, texts } = read(appleSilicon, locale);
      const note = main.querySelector('#before-macos')!.textContent!;
      const older = main.querySelector('.dl-fold')!.textContent!;
      const replaces = version === '1.1.0' ? app.replaces : app.native_replaces;
      for (const text of [app.replaces, app.native_replaces])
        expect(older.includes(text)).toBe(text === replaces);
      if (version !== '1.1.1') {
        expect(hrefs('a')).not.toContain(previousPath);
        for (const text of [
          app.native_update,
          app.native_restore_first,
          app.native_restore_previous,
        ])
          expect(main.textContent).not.toContain(text);
        return;
      }
      // First how 1.1.0 updates, then 1.0. The ways back keep that order.
      expect(texts('#before-macos p').slice(0, 2)).toEqual([
        app.native_update,
        app.native_gaps,
      ]);
      expect(note.indexOf(app.native_restore_previous)).toBeGreaterThan(-1);
      expect(note.indexOf(app.native_restore_previous)).toBeLessThan(
        note.indexOf(app.native_restore_first)
      );
      expect(hrefs('#before-macos a').slice(-2)).toEqual([
        previousPath,
        restorePath,
      ]);
      expect(app.native_restore_first).not.toContain('{');
    }
  );

  it('limits the research export warning to the Mac Stable offer', () => {
    const version = '1.1.0';
    apps = {
      macos: null,
      macosIntel: { ...intel, version },
      windows: { ...packages.windows, version },
      linux: { ...packages.linux, version },
    };
    const { main } = read(intelMac, locale);
    expect(main.querySelector(`a[href="${restorePath}"]`)).toBeNull();
    expect(main.textContent).not.toContain(own(app.native_restore, version));
    expect(main.querySelector('#before-macosIntel')?.textContent).toContain(
      tar(version)
    );
    expect(main.textContent).not.toContain(
      own(app.native_research_export, version)
    );
    expect(main.textContent).not.toContain(own(app.native_memories, version));
    expect(main.textContent).not.toContain(own(app.native_ai_keys, version));
  });

  it('keeps the cautious TAR warning on a 1.0.3 offer', () => {
    const version = '1.0.3';
    apps = { ...apps, macos: { ...mac, version } };
    const { main } = read(appleSilicon, locale);
    expect(main.textContent).toContain(tar(version));
    expect(tar(version)).toContain('Tuturuuu 1.0.3');
    expect(main.textContent).not.toContain(
      own(app.native_research_export, version)
    );
    expect(main.textContent).not.toContain(own(app.native_memories, version));
  });

  const mac100 = {
    open: ['lumen_tar', 'lumen_link'],
    older: ['lumen_keep', 'replaces'],
    data: ['lumen_data', 'lumen_cloud'],
  };
  it.each([
    ['macos', limitsOf(NEW_DESKTOP.macos!, '1.0.0'), mac100],
    [
      'macosIntel',
      ['lumen_tar', 'lumen_data', 'lumen_link', 'lumen_cloud'],
      {
        open: ['lumen_tar', 'lumen_link'],
        older: ['replaces'],
        data: ['lumen_data', 'lumen_cloud'],
      },
    ],
    [
      'windows',
      ['unsigned', 'lumen_samples', 'earlier_beta'],
      { open: ['lumen_samples'], older: ['earlier_beta'] },
    ],
    [
      'linux',
      ['lumen_samples', 'password_store'],
      { open: ['lumen_samples'], help: ['password_store'] },
    ],
  ] as const)(
    'says for %s with %j only what is true there, each in its place',
    (system, limits, expected) => {
      const version = '1.0.0';
      const detected = system === 'macosIntel' ? 'macos' : system;
      const architecture = system === 'macos' ? 'arm64' : 'x64';
      apps = { ...apps, [system]: { ...packages[detected], version, limits } };
      const { main, texts } = read({ detected, architecture }, locale);
      const within = (el?: Element | null) =>
        sentences
          .filter((key) =>
            el?.textContent?.includes(
              key === 'lumen_tar' ? tar(version) : app[key]
            )
          )
          .sort();
      const places: Record<string, readonly string[]> = expected;
      const list = (...parts: (readonly string[] | undefined)[]) =>
        parts.flatMap((part) => part ?? []).sort();
      const [older, second] = main.querySelectorAll('.dl-fold');
      expect(within(main.querySelector(`#before-${system}`))).toEqual(
        list(places.open)
      );
      expect(within(older)).toEqual(list(places.older));
      expect(within(second)).toEqual(list(places.data, places.help));
      expect(within(main)).toEqual(list(...Object.values(places)));
      if (system === 'windows')
        expect(texts('#before-windows h3')).toEqual([
          `Windows · ${copy.windows.unsigned}`,
        ]);
    }
  );

  it('says beside the version which one is a beta', () => {
    const facts = (
      system: System,
      limits: NewDesktopPackage['limits'] = []
    ) => {
      apps = { ...apps, [system]: { ...packages[system], limits } };
      const visitor = { detected: system, architecture: null } as const;
      return optionsFor(visitor, locale)[system].facts;
    };
    expect(facts('macos')).toMatch(/^9\.8\.7 · /);
    for (const system of ['windows', 'linux'] as const) {
      expect(facts(system)).toMatch(/^9\.8\.7 · /);
      expect(facts(system, ['beta'])).toMatch(/^9\.8\.7 beta · /);
    }
  });

  it('keeps the places other pages link to', () => {
    for (const on of [false, true]) {
      if (on) turnOn('macos');
      const { main, hrefs } = read(unnamedMac, locale);
      const place = main.querySelector('details#lumen')!;
      expect(place.querySelector('#lumen-title')).not.toBeNull();
      expect(place.textContent).toContain(copy.lumen.tar_note);
      expect(hrefs('#lumen a')).toEqual(
        expect.arrayContaining([LUMEN_MAC_URL, LUMEN_RELEASES_URL])
      );
    }
  });
});
