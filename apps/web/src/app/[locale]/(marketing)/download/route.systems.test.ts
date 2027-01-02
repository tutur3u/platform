// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DESKTOP_PACKAGES, parseDesktopRelease } from '@/lib/desktop-downloads';
import type { NewDesktopPackage, NewDesktopSystem } from './new-desktop';

vi.mock('server-only', () => ({}));
vi.mock('next/server', () => ({ connection: async () => undefined }));
vi.mock('next-intl/navigation', () => ({ createNavigation: () => ({}) }));
const data = vi.hoisted(() => ({
  status: vi.fn(),
  mobile: vi.fn(),
  desktop: vi.fn(),
  saved: vi.fn(),
  app: vi.fn(),
}));
vi.mock('@opennextjs/cloudflare/cloudflare-context', () => ({
  getCloudflareContext: () => ({ ctx: { waitUntil: () => undefined } }),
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

const tag = 'desktop-v0.27.59-1000041';
const base = 'https://github.com/tutur3u/platform/releases';
// Every file has a size and a checksum of its own.
const earlier = {
  windows: { size: 28, sha256: 'a'.repeat(64) },
  macos: { size: 92, sha256: 'b'.repeat(64) },
  linux: { size: 55, sha256: 'c'.repeat(64) },
} as const;
const earlierSystems = ['windows', 'macos', 'linux'] as const;
const packageUrl = (platform: 'macos' | 'windows' | 'linux') =>
  `${base}/download/${tag}/${DESKTOP_PACKAGES[platform].name}`;
const full = parseDesktopRelease({
  tag_name: tag,
  draft: false,
  prerelease: true,
  html_url: `${base}/tag/${tag}`,
  body: `<!-- tuturuuu-desktop-macos-installed {"tag":"${tag}","sha256":"${earlier.macos.sha256}"} -->`,
  assets: earlierSystems.map((system) => ({
    name: DESKTOP_PACKAGES[system].name,
    state: 'uploaded',
    size: earlier[system].size * 1024 * 1024,
    digest: `sha256:${earlier[system].sha256}`,
    browser_download_url: packageUrl(system),
  })),
});
// The copy that ships with the website has no macOS package.
const partial = full && {
  ...full,
  downloads: full.downloads.filter(({ platform }) => platform !== 'macos'),
};

const never = new Promise<never>(() => undefined);
const intelHints = { 'sec-ch-ua-arch': '"x86"', 'sec-ch-ua-bitness': '"64"' };

/** Opens the page on a Mac. */
async function visit(headers: Record<string, string> = {}) {
  const response = await GET(
    new Request('https://tuturuuu.com/en/download', {
      headers: {
        'user-agent':
          'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/143.0.0.0 Safari/537.36',
        ...headers,
      },
    }),
    { params: Promise.resolve({ locale: 'en' }) }
  );
  const html = (await response.text()).replaceAll('&nbsp;', ' ');
  return new DOMParser().parseFromString(html, 'text/html');
}

/** Opens the page on a Mac and returns the links a selector finds. */
async function open(headers: Record<string, string> = {}) {
  const document = await visit(headers);
  return (selector: string) =>
    Array.from(document.querySelectorAll(selector), (link) =>
      link.getAttribute('href')
    );
}

/** Opens the page and proves that it is complete after exactly this wait. */
async function openAfter(
  milliseconds: number,
  headers: Record<string, string> = {}
) {
  let complete = false;
  const page = open(headers).then((hrefs) => {
    complete = true;
    return hrefs;
  });
  await vi.advanceTimersByTimeAsync(milliseconds - 1);
  expect(complete).toBe(false);
  await vi.advanceTimersByTimeAsync(1);
  return page;
}

const lead = '.pick[data-platform=macos] a.btn';
const newMac: NewDesktopPackage = {
  app: 'Tuturuuu',
  version: '9.8.7',
  url: 'https://tuturuuu.com/desktop/download/9.8.7/Tuturuuu-macos-arm64.dmg',
  size: 180 * 1024 * 1024,
  sha256: 'd'.repeat(64),
  minimumOs: '13',
  limits: ['sign_in'],
};
const newIntel: NewDesktopPackage = {
  ...newMac,
  version: '9.9.0',
  url: 'https://tuturuuu.com/desktop/download/9.9.0/Tuturuuu-macos-x64.dmg',
  size: 190 * 1024 * 1024,
  sha256: 'e'.repeat(64),
};
const offer = (
  apps: Partial<
    Record<NewDesktopSystem, NewDesktopPackage | Promise<NewDesktopPackage>>
  >
) =>
  data.app.mockImplementation(
    async (system: NewDesktopSystem) => apps[system] ?? null
  );

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  data.status.mockResolvedValue({ ios: null, android: null, desktop: null });
  data.mobile.mockResolvedValue({
    ios: { store: null, betaUrl: null },
    android: { store: null, betaUrl: null },
  });
  data.desktop.mockResolvedValue(full);
  data.saved.mockResolvedValue(partial);
});
afterEach(() => {
  vi.useRealTimers();
});

describe('the new app of one system', () => {
  it('shows the new Mac app while the list of another system is late', async () => {
    offer({ macos: newMac, linux: never });
    const hrefs = await openAfter(1200);
    expect(hrefs(lead)).toEqual([newMac.url]);
    expect(hrefs('main a')).toContain(packageUrl('linux'));
  });

  it('keeps the earlier Mac app while the list of another system is late', async () => {
    offer({ macos: newMac, linux: never });
    const hrefs = await openAfter(1200);
    expect(hrefs('.dl-row a.btn').slice(0, 2)).toEqual([
      newMac.url,
      packageUrl('macos'),
    ]);
  });

  it('shows the earlier Mac app while the list for Macs is late', async () => {
    offer({ macos: never });
    const hrefs = await openAfter(1200);
    expect(hrefs(lead)).toEqual([packageUrl('macos')]);
  });

  it('lets a Mac visitor wait for the new app when no other is offered', async () => {
    data.desktop.mockResolvedValue(partial);
    offer({
      macos: new Promise((resolve) => {
        setTimeout(() => resolve(newMac), 2000);
      }),
    });
    const hrefs = await openAfter(2000);
    expect(hrefs(lead)).toEqual([newMac.url]);
  });

  it('does not offer a saved Mac package the lookup no longer has', async () => {
    data.desktop.mockResolvedValue(partial);
    data.saved.mockResolvedValue(full);
    offer({
      macos: new Promise((resolve) => {
        setTimeout(() => resolve(newMac), 2000);
      }),
    });
    const hrefs = await openAfter(2000);
    expect(hrefs(lead)).toEqual([newMac.url]);
    expect(hrefs('main a')).not.toContain(packageUrl('macos'));
  });

  it('shows the new Mac app when another system cannot be read', async () => {
    data.app.mockImplementation(async (system: NewDesktopSystem) => {
      if (system === 'windows') throw new Error('offline');
      return system === 'macos' ? newMac : null;
    });
    const hrefs = await open();
    expect(hrefs(lead)).toEqual([newMac.url]);
    expect(hrefs('main a')).toContain(packageUrl('windows'));
  });

  it('does not keep an Intel Mac waiting once its app is known', async () => {
    offer({ macosIntel: newIntel });
    for (const read of [data.status, data.mobile, data.desktop])
      read.mockReturnValue(never);
    const hrefs = await openAfter(1200, intelHints);
    expect(hrefs(lead)).toEqual([newIntel.url]);
  });

  it('keeps only an Intel Mac waiting once the new app is known', async () => {
    offer({ macos: newMac });
    for (const read of [data.status, data.mobile, data.desktop])
      read.mockReturnValue(never);
    const hrefs = await openAfter(1200);
    expect(hrefs(lead)).toEqual([newMac.url]);
    data.desktop.mockReturnValue(
      new Promise((resolve) => {
        setTimeout(() => resolve(full), 2000);
      })
    );
    data.status.mockResolvedValue({ ios: null, android: null, desktop: null });
    data.mobile.mockResolvedValue({
      ios: { store: null, betaUrl: null },
      android: { store: null, betaUrl: null },
    });
    const intel = await openAfter(2000, intelHints);
    expect(intel(lead)).toEqual([packageUrl('macos')]);
  });
});

it.each([
  ['the earlier apps alone', {}],
  ['a new app for one kind of Mac', { macos: newMac }],
  ['new apps for both', { macos: newMac, macosIntel: newIntel }],
])('shows every file with its own size and checksum: %s', async (_, apps) => {
  offer(apps);
  const files = [
    ...earlierSystems.map((system) => ({
      url: packageUrl(system),
      size: earlier[system].size * 1024 * 1024,
      sha256: earlier[system].sha256,
    })),
    ...Object.values(apps),
  ];
  for (const headers of [{}, intelHints]) {
    const document = await visit(headers);
    const nameOf = new Map<string, string | null>();
    for (const place of document.querySelectorAll('.pick,.dl-row')) {
      const href = place.querySelector('a.btn')?.getAttribute('href');
      const file = files.find(({ url }) => url === href);
      if (!file) continue;
      expect(place.querySelector('.dl-facts,h4+p')?.textContent).toContain(
        ` · ${file.size / 1024 / 1024} MB · `
      );
      const name = place.querySelector('h4')?.textContent;
      if (name) nameOf.set(name, file.url);
    }
    const shown = Array.from(document.querySelectorAll('.dl-sum'), (sum) => {
      // A file with a warning has its checksum in a fold of that warning.
      let title =
        sum.closest('.dl-group')?.querySelector('h3') ??
        sum.previousElementSibling!;
      while (title.tagName !== 'H3') title = title.previousElementSibling!;
      // An app without a row has its link right below.
      const link = sum.nextElementSibling?.querySelector('a[href]');
      const name = title.textContent!.split(' · ')[0]!;
      return [link?.getAttribute('href') ?? nameOf.get(name), sum.textContent];
    });
    expect(shown.sort()).toEqual(
      files.map(({ url, sha256 }) => [url, sha256]).sort()
    );
  }
});
