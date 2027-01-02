// @vitest-environment jsdom
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { getLaunchableApp } from '@tuturuuu/utils/launchable-apps';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { APP_PUBLIC_PATHS } from '@/constants/public_paths';
import { DESKTOP_PACKAGES, parseDesktopRelease } from '@/lib/desktop-downloads';
import { refinePlatform } from '@/lib/download-platform';
import { useNavigation } from '../../shared/navigation-config';
import { messages } from './copy';
import { LUMEN_MAC_URL, LUMEN_RELEASES_URL } from './lumen';
import { openScript, refineScript } from './script';

vi.mock('server-only', () => ({}));
vi.mock('next/server', () => ({ connection: async () => undefined }));
vi.mock('next-intl/navigation', () => ({ createNavigation: () => ({}) }));
const data = vi.hoisted(() => ({
  status: vi.fn(),
  mobile: vi.fn(),
  desktop: vi.fn(),
  saved: vi.fn(),
  background: vi.fn(),
  app: vi.fn(),
}));
vi.mock('@opennextjs/cloudflare/cloudflare-context', () => ({
  getCloudflareContext: () => ({ ctx: { waitUntil: data.background } }),
}));
vi.mock('@/lib/app-release-status.server', () => ({
  getBetaReleaseStatuses: data.status,
}));
vi.mock('@/lib/mobile-store-listings.server', () => ({
  getMobileStoreListings: data.mobile,
}));
vi.mock('./new-desktop.server', () => ({ getNewDesktop: data.app }));
vi.mock('@/lib/desktop-downloads.server', () => ({
  getDesktopRelease: data.desktop,
  getSavedDesktopRelease: data.saved,
}));

import { GET } from './route';

const agents = {
  macos:
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/143.0.0.0 Safari/537.36',
  windows:
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Gecko/20100101 Firefox/146.0',
  linux: 'Mozilla/5.0 (X11; Linux x86_64; rv:146.0) Gecko/20100101',
  ios: 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) Safari/604.1',
  android: 'Mozilla/5.0 (Linux; Android 16; Pixel 10) Chrome/143.0.0.0 Mobile',
  web: 'Tuturuuu-Release-Check',
} as const;
type Platform = keyof typeof agents;

const tag = 'desktop-v0.27.59-1000041';
const base = 'https://github.com/tutur3u/platform/releases';
const sha256 = 'a'.repeat(64);
const packageUrl = (platform: 'macos' | 'windows' | 'linux', release = tag) =>
  `${base}/download/${release}/${DESKTOP_PACKAGES[platform].name}`;
const testflight = 'https://testflight.apple.com/join/example';
const play = 'https://play.google.com/apps/testing/com.tuturuuu.app.mobile';

function publish(release = tag) {
  const build = { version: '0.27.63', build: 1000045, note: null };
  data.app.mockResolvedValue(null);
  data.status.mockResolvedValue({ ios: build, android: build, desktop: null });
  data.mobile.mockResolvedValue({
    ios: { store: null, betaUrl: testflight },
    android: { store: null, betaUrl: play },
  });
  data.desktop.mockResolvedValue(
    parseDesktopRelease({
      tag_name: release,
      draft: false,
      prerelease: true,
      html_url: `${base}/tag/${release}`,
      // macOS files are offered only with the publisher's launch proof.
      body: `<!-- tuturuuu-desktop-macos-installed {"tag":"${release}","sha256":"${sha256}"} -->`,
      assets: Object.values(DESKTOP_PACKAGES).map(({ name }) => ({
        name,
        state: 'uploaded',
        size: 1024 * 1024,
        digest: `sha256:${sha256}`,
        browser_download_url: `${base}/download/${release}/${name}`,
      })),
    })
  );
}

const visit = (
  locale: string,
  platform: Platform = 'macos',
  headers: Record<string, string> = {}
) =>
  GET(
    new Request(`https://tuturuuu.com/${locale}/download`, {
      headers: { 'user-agent': agents[platform], ...headers },
    }),
    { params: Promise.resolve({ locale }) }
  );

async function open(
  locale: 'en' | 'vi',
  platform: Platform = 'macos',
  headers: Record<string, string> = {}
) {
  const response = await visit(locale, platform, headers);
  const html = await response.text();
  const document = new DOMParser().parseFromString(
    html.replaceAll('&nbsp;', ' '),
    'text/html'
  );
  const hrefs = (selector: string) =>
    Array.from(document.querySelectorAll(selector), (link) =>
      link.getAttribute('href')
    );
  return { response, html, document, hrefs, copy: messages[locale] };
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  publish();
});

describe.each(['en', 'vi'] as const)('download document in %s', (locale) => {
  it('offers every download, address and command', async () => {
    const { response, html, document, hrefs, copy } = await open(locale);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-language')).toBe(locale);
    expect(response.headers.get('cache-control')).toContain('no-store');
    expect(document.documentElement.lang).toBe(locale);
    expect(hrefs('main a')).toEqual(
      expect.arrayContaining([
        packageUrl('macos'),
        packageUrl('windows'),
        packageUrl('linux'),
        testflight,
        play,
        '/login',
        '/contact',
        LUMEN_MAC_URL,
        `${locale === 'vi' ? '/vi' : ''}/changelog`,
        `${getLaunchableApp('docs')?.productionUrl}/reference/packages/sdk`,
      ])
    );
    const { lumen, macos, mobile_account, mobile_invite, windows } =
      copy.desktop_download;
    // Everything longer is folded.
    const folds = Array.from(
      document.querySelectorAll('[aria-labelledby=know] details.dl-fold')
    );
    expect(folds).toHaveLength(3);
    for (const item of folds) expect(item.hasAttribute('open')).toBe(false);
    expect(folds[1]!.textContent).toContain(macos.installation);
    expect(folds[1]!.textContent).toContain(windows.legacy_update);
    expect(folds[1]!.querySelectorAll('.dl-sum')).toHaveLength(2);
    const notes = Array.from(document.querySelectorAll('.dl-group'));
    expect(notes.map(({ id }) => id)).toEqual([
      'before-windows',
      'before-mobile',
    ]);
    for (const part of [
      windows.may_be_unsigned,
      windows.smartscreen,
      windows.installation,
      sha256,
    ])
      expect(notes[0]!.textContent).toContain(part);
    for (const part of [mobile_invite, mobile_account])
      expect(notes[1]!.textContent).toContain(part);
    for (const note of notes) expect(note.closest('details')).toBeNull();
    // Each download names its own version.
    const shown = Array.from(
      document.querySelectorAll('.dl-row h4+p'),
      (el) => el.textContent!.split(' · ')[0]
    );
    expect(shown).toEqual([
      ...Array(3).fill('0.27.59 beta'),
      ...Array(2).fill('0.27.63'),
    ]);
    expect(document.querySelectorAll('main .qr')).toHaveLength(1);
    expect(document.querySelector('.dl-art')?.hasAttribute('inert')).toBe(true);
    expect(
      Array.from(
        document.querySelectorAll('.dl-cmd code'),
        (el) => el.textContent
      )
    ).toEqual(['bun add -g tuturuuu', 'npm install -g tuturuuu']);
    const section = document.querySelector('#lumen')!;
    expect(
      Array.from(section.querySelectorAll('a'), (link) =>
        link.getAttribute('href')
      )
    ).toEqual([
      `${locale === 'vi' ? '/vi' : ''}/changelog?app=lumen`,
      LUMEN_MAC_URL,
      LUMEN_RELEASES_URL,
    ]);
    // An open line leads there, because the note is about lost files.
    const question = document.querySelector('a[href="#lumen-title"]')!;
    expect(question.textContent).toBe(lumen.tar_check);
    expect(question.closest('details')).toBeNull();
    expect(question.parentElement!.textContent).toContain(lumen.tar_question);
    for (const text of [lumen.tar_note, lumen.mac_note])
      expect(section.textContent).toContain(text);
    expect(gzipSync(html).length).toBeLessThan(40 * 1024);
  });

  it('keeps the document valid and its anchors reachable', async () => {
    const { document, hrefs } = await open(locale, 'web');
    expect(document.querySelectorAll('h1')).toHaveLength(1);
    const ids = Array.from(document.querySelectorAll('[id]'), (el) => el.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const href of hrefs('a[href^="#"]'))
      expect(ids).toContain(href!.slice(1));
    for (const el of document.querySelectorAll('[aria-labelledby]'))
      expect(ids).toContain(el.getAttribute('aria-labelledby'));
    for (const link of document.querySelectorAll('a[target=_blank]'))
      expect(link.getAttribute('rel')).toBe('noopener noreferrer');
    for (const path of document
      .querySelector('style')!
      .textContent.matchAll(/url\("([^"]+)"\)/g))
      expect(path[1]).toContain(
        createHash('sha256')
          .update(readFileSync(`public${path[1]}`))
          .digest('hex')
          .slice(0, 12)
      );
  });

  it('keeps the metadata search engines and previews use', async () => {
    const { document, copy } = await open(locale);
    const { title, description } = copy.desktop_download;
    const url = `https://tuturuuu.com${locale === 'vi' ? '/vi' : ''}/download`;
    const meta = (name: string) =>
      document
        .querySelector(`meta[name="${name}"],meta[property="${name}"]`)
        ?.getAttribute('content');
    expect(document.title).toBe(`${title} | Tuturuuu`);
    expect(meta('description')).toBe(description);
    expect(meta('robots')).toBe('index, follow');
    expect(meta('googlebot')).toBe(
      'index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1'
    );
    expect(meta('og:title')).toBe(title);
    expect(meta('og:url')).toBe(url);
    expect(meta('twitter:card')).toBe('summary_large_image');
    expect(
      document.querySelector('link[rel=canonical]')?.getAttribute('href')
    ).toBe(url);
    expect(
      Array.from(document.querySelectorAll('link[rel=alternate]'), (el) => [
        el.getAttribute('hreflang'),
        el.getAttribute('href'),
      ])
    ).toEqual([
      ['en-US', 'https://tuturuuu.com/download'],
      ['vi-VN', 'https://tuturuuu.com/vi/download'],
      ['x-default', 'https://tuturuuu.com/download'],
    ]);
  });

  it('keeps the header links, sign-in and language switch', async () => {
    const { document, hrefs, copy } = await open(locale);
    const label = (key: string) =>
      key
        .split('.')
        .reduce<unknown>(
          (value, part) => (value as Record<string, unknown>)[part],
          copy
        );
    const resources = useNavigation(label)
      .categories.find(({ title }) => title === 'resources')!
      .items.filter(({ href }) => href !== '/download');
    expect(
      Array.from(document.querySelectorAll('#resources a'), (link) => [
        link.getAttribute('href'),
        link.textContent,
      ])
    ).toEqual(resources.map(({ href, label: text }) => [href, text]));
    for (const area of ['.links', '.jump'])
      expect(hrefs(`${area} a`)).toEqual(
        expect.arrayContaining([
          '/products',
          '/?hash-nav=1#pricing',
          '/about',
          '/contact',
          ...resources.map(({ href }) => href),
        ])
      );
    expect(hrefs('header .signin,header .panel .quiet')).toEqual([
      '/login',
      '/login',
    ]);
    expect(hrefs('.bar>.lang a')).toEqual(['/en/download', '/vi/download']);
  });

  it('leads a Mac to the browser while its build is withheld', async () => {
    const heldTag = 'desktop-v0.27.58-1000040';
    publish(heldTag);
    data.status.mockResolvedValue({
      ios: null,
      android: null,
      desktop: {
        version: '0.27.58',
        build: 1000040,
        note: null,
        desktopComplete: true,
        macos: { state: 'withheld', reason: 'unproven' },
      },
    });
    const { document, hrefs, copy } = await open(locale);
    const pick = document.querySelector('.pick[data-platform=macos]')!;
    expect(pick.querySelector('a')?.getAttribute('href')).toBe('/login');
    expect(pick.textContent).toContain(
      copy.desktop_download.download_unproven_note.replace('{platform}', 'Mac')
    );
    const links = hrefs('main a');
    expect(links.join()).not.toContain(DESKTOP_PACKAGES.macos.name);
    for (const platform of ['windows', 'linux'] as const)
      expect(links).toContain(packageUrl(platform, heldTag));
  });

  it('keeps every download when the status cannot be read', async () => {
    data.status.mockRejectedValue(new Error('offline'));
    const { hrefs } = await open(locale);
    expect(data.desktop).toHaveBeenCalledWith(
      ...Array.from({ length: 5 }, () => undefined)
    );
    expect(hrefs('.dl-row a')).toEqual(
      expect.arrayContaining([
        testflight,
        play,
        packageUrl('macos'),
        packageUrl('windows'),
        packageUrl('linux'),
      ])
    );
    expect(hrefs('.dl-row a')).not.toContain('/contact');
  });

  it('still answers when no release data can be read', async () => {
    for (const read of Object.values(data))
      read.mockRejectedValue(new Error('offline'));
    const { response, document, hrefs, copy } = await open(locale);
    expect(response.status).toBe(200);
    const pick = document.querySelector('.pick[data-platform=macos]')!;
    expect(pick.textContent).toContain(
      copy.desktop_download.download_unknown_note.replace('{platform}', 'Mac')
    );
    expect(pick.querySelector('a')?.getAttribute('href')).toBe('/login');
    expect(hrefs('main a').join()).not.toContain('/download/desktop-v');
    expect(hrefs('main a')).toContain(LUMEN_MAC_URL);
    expect(document.querySelectorAll('.dl-row a.btn')).toHaveLength(5);
    expect(document.querySelector('.dl-sum')).toBeNull();
    expect(document.querySelector('footer')).not.toBeNull();
  });
});

describe('platform choice', () => {
  it.each([
    ['"x86"', 'windows'],
    ['"arm"', 'web'],
    [null, 'web'],
  ])('asks Chromium for the processor and reads %s', async (arch, primary) => {
    const response = await visit('en', 'windows', {
      'user-agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/143.0.0.0 Safari/537.36',
      ...(arch && { 'sec-ch-ua-arch': arch, 'sec-ch-ua-bitness': '"64"' }),
    });
    for (const header of ['accept-ch', 'critical-ch'])
      expect(response.headers.get(header)).toBe(
        'Sec-CH-UA-Arch, Sec-CH-UA-Bitness'
      );
    expect(await response.text()).toContain(`data-primary="${primary}"`);
  });

  it.each([
    ['macos', packageUrl('macos'), 'desktop'],
    ['windows', packageUrl('windows'), 'desktop'],
    ['linux', packageUrl('linux'), 'desktop'],
    ['ios', testflight, 'mobile'],
    ['android', play, 'mobile'],
    ['web', '/login', 'desktop'],
  ] as const)('leads %s visitors with their download', async (...expected) => {
    const [platform, href, device] = expected;
    const { document } = await open('en', platform);
    const main = document.querySelector<HTMLElement>('main')!;
    expect(main.dataset).toMatchObject({ primary: platform, device });
    const pick = main.querySelector(`.pick[data-platform=${platform}]`)!;
    expect(pick.querySelector('a.btn')?.getAttribute('href')).toBe(href);
  });

  it.each([
    ['macos', 5, 'macOS', 'ios'],
    ['macos', 0, 'macOS', 'macos'],
    ['windows', 10, 'Windows', 'windows'],
    ['web', 0, 'macOS', 'macos'],
    // The processor is unknown here, so no Windows or Linux package leads.
    ['web', 0, 'Windows', 'web'],
    ['web', 0, 'Linux', 'web'],
    ['web', 5, 'Android', 'android'],
    ['web', 0, 'constructor', 'web'],
    ['web', 0, undefined, 'web'],
  ] as const)(
    'corrects %s (%i touch points, hint %s) to %s',
    async (detected, maxTouchPoints, uaPlatform, primary) => {
      const main = (await open('en', detected)).document.querySelector('main')!;
      new Function('document', 'navigator', refineScript)(
        { currentScript: { parentElement: main } },
        { maxTouchPoints, userAgentData: { platform: uaPlatform } }
      );
      const platform = refinePlatform(detected, { maxTouchPoints, uaPlatform });
      expect(main.dataset.primary).toBe(primary);
      expect(main.dataset.device).toBe(
        platform === 'ios' || platform === 'android' ? 'mobile' : 'desktop'
      );
      expect(
        main.querySelector(`.pick[data-platform=${primary}]`)
      ).not.toBeNull();
    }
  );
});

describe('when release data does not arrive in time', () => {
  const never = new Promise<never>(() => undefined);
  const saved = async () => {
    data.saved.mockResolvedValue(await data.desktop());
  };

  /** Opens the page and proves that it is complete after exactly this wait. */
  const openAfter = async (
    milliseconds: number,
    platform: Platform,
    locale: 'en' | 'vi' = 'en',
    headers: Record<string, string> = {}
  ) => {
    let complete = false;
    const page = open(locale, platform, headers).then((result) => {
      complete = true;
      return result;
    });
    await vi.advanceTimersByTimeAsync(milliseconds - 1);
    expect(complete).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    return page;
  };
  const withoutMac = async () => {
    const full = await data.desktop();
    const downloads = full.downloads.filter(
      ({ platform }: { platform: string }) => platform !== 'macos'
    );
    return { full, partial: { ...full, downloads } };
  };

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it.each(['en', 'vi'] as const)(
    'answers in %s after 1.2 seconds from the saved packages',
    async (locale) => {
      await saved();
      for (const read of [data.status, data.mobile, data.desktop])
        read.mockReturnValue(never);
      const { hrefs, document } = await openAfter(1200, 'macos', locale);
      expect(hrefs('main a')).toEqual(
        expect.arrayContaining([
          packageUrl('macos'),
          packageUrl('windows'),
          packageUrl('linux'),
        ])
      );
      expect(document.querySelector('footer')).not.toBeNull();
      expect(data.background).toHaveBeenCalledOnce();
    }
  );

  it('waits longer only for a Mac visitor without a macOS package', async () => {
    const { partial } = await withoutMac();
    data.saved.mockResolvedValue(partial);
    for (const read of [data.status, data.mobile, data.desktop])
      read.mockReturnValue(never);
    for (const [platform, wait] of [
      ['windows', 1200],
      ['web', 1200],
      ['macos', 4000],
    ] as const) {
      const { hrefs } = await openAfter(wait, platform);
      expect(hrefs('main a')).toContain(packageUrl('windows'));
      expect(hrefs('main a')).not.toContain(packageUrl('macos'));
    }
  });

  it('shows a Mac visitor the macOS package once the status names it', async () => {
    const { full, partial } = await withoutMac();
    data.saved.mockImplementation(async (version?: string) =>
      version ? full : partial
    );
    const desktop = { version: '0.27.59', build: 1000041, note: null };
    data.status.mockReturnValue(
      new Promise((resolve) => {
        setTimeout(() => resolve({ ios: null, android: null, desktop }), 2000);
      })
    );
    for (const read of [data.mobile, data.desktop]) read.mockReturnValue(never);
    const { hrefs } = await openAfter(2000, 'macos');
    expect(hrefs('main a')).toContain(packageUrl('macos'));
  });

  it('keeps to the status when the lookup stays late for a Mac visitor', async () => {
    const { partial } = await withoutMac();
    const downloads = partial.downloads.filter(
      ({ platform }: { platform: string }) => platform === 'linux'
    );
    // The status no longer lists the Windows package that was saved earlier.
    data.saved.mockImplementation(async (version?: string) =>
      version ? { ...partial, downloads } : partial
    );
    const desktop = {
      version: '0.27.59',
      build: 1000041,
      note: null,
      desktopComplete: true,
    };
    data.status.mockReturnValue(
      new Promise((resolve) => {
        setTimeout(() => resolve({ ios: null, android: null, desktop }), 2000);
      })
    );
    data.desktop.mockReturnValue(never);
    const { hrefs } = await openAfter(4000, 'macos');
    expect(hrefs('main a')).toContain(packageUrl('linux'));
    expect(hrefs('main a')).not.toContain(packageUrl('windows'));
  });

  it('shows no status that arrives after the packages were chosen', async () => {
    const { full } = await withoutMac();
    const status = await data.status();
    data.status.mockReturnValue(
      new Promise((resolve) => {
        setTimeout(() => resolve(status), 1300);
      })
    );
    data.saved.mockReturnValue(
      new Promise((resolve) => {
        setTimeout(() => resolve(full), 1350);
      })
    );
    data.desktop.mockReturnValue(never);
    const { html, hrefs } = await openAfter(1350, 'windows');
    expect(hrefs('main a')).toContain(packageUrl('windows'));
    expect(html).not.toContain(status.ios.version);
  });

  it('uses the saved packages when the lookup fails', async () => {
    await saved();
    data.desktop.mockRejectedValue(new Error('unavailable'));
    const { hrefs } = await open('en');
    expect(hrefs('main a')).toContain(packageUrl('windows'));
  });

  it('gives the saved packages the status it did read', async () => {
    await saved();
    const desktopRelease = await data.saved();
    data.status.mockResolvedValue({
      ios: null,
      android: null,
      desktop: {
        version: '0.27.59',
        build: 1000041,
        note: null,
        desktopRelease,
        desktopComplete: true,
        macosListed: true,
      },
    });
    data.desktop.mockReturnValue(never);
    await openAfter(1200, 'macos');
    expect(data.saved).toHaveBeenLastCalledWith(
      '0.27.59',
      1000041,
      desktopRelease,
      true,
      true
    );
  });

  it('does not use them when the answer is that nothing is offered', async () => {
    await saved();
    data.desktop.mockResolvedValue(null);
    const { hrefs } = await open('en');
    expect(hrefs('main a').join()).not.toContain('/download/desktop-v');
    expect(data.saved).not.toHaveBeenCalled();
  });
});

it('serves only its two languages at a public path', async () => {
  expect((await visit('fr')).status).toBe(404);
  expect(APP_PUBLIC_PATHS).toContain('/download');
});

it('escapes release text before it enters the document', async () => {
  data.status.mockResolvedValue({
    ios: { version: '1.0.0', build: 1, note: '<img src=x onerror=alert(1)>' },
    android: null,
    desktop: null,
  });
  const { document } = await open('en', 'ios');
  expect(document.querySelector('main img')).toBeNull();
  expect(document.querySelector('main')!.textContent).toContain('<img src=x');
});

it.each(['lumen', 'lumen-title', 'before-windows', ''])(
  'opens only the fold that a link to #%s leads into',
  async (id) => {
    const { document } = await open('en');
    const scrolled = vi.fn();
    const focused = vi.fn();
    for (const el of document.querySelectorAll<HTMLElement>('[id]'))
      Object.assign(el, { scrollIntoView: scrolled, focus: focused });
    const listen = vi.fn();
    new Function('document', 'location', 'addEventListener', openScript)(
      document,
      { hash: id && `#${id}` },
      listen
    );
    const opened = Array.from(document.querySelectorAll('.dl-fold[open]'));
    const inside = id.startsWith('lumen');
    expect(opened.map((el) => el.id)).toEqual(inside ? ['lumen'] : []);
    expect(scrolled).toHaveBeenCalledTimes(inside ? 1 : 0);
    expect(focused).toHaveBeenCalledTimes(inside ? 1 : 0);
    expect(listen).toHaveBeenCalledWith('hashchange', expect.any(Function));
  }
);

it('opens the fold again when the same link is clicked twice', async () => {
  const { document } = await open('en');
  for (const el of document.querySelectorAll<HTMLElement>('[id]'))
    Object.assign(el, { scrollIntoView: vi.fn(), focus: vi.fn() });
  const location = { hash: '#lumen-title' };
  new Function('document', 'location', 'addEventListener', openScript)(
    document,
    location,
    vi.fn()
  );
  const fold = document.querySelector<HTMLDetailsElement>('#lumen')!;
  const click = (href: string) =>
    document
      .querySelector(`main a[href="${href}"]`)!
      .dispatchEvent(new MouseEvent('click', { bubbles: true }));
  fold.open = false;
  // Another link changes the address, which the page hears by itself.
  click('#before-windows');
  expect(fold.open).toBe(false);
  click('#lumen-title');
  expect(fold.open).toBe(true);
});
