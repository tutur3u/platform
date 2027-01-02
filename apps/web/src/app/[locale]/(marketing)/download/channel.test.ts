// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { nightlyScript } from './channel';
import { messages } from './copy';

vi.mock('server-only', () => ({}));
vi.mock('next/server', () => ({ connection: async () => undefined }));
vi.mock('next-intl/navigation', () => ({ createNavigation: () => ({}) }));
vi.mock('@opennextjs/cloudflare/cloudflare-context', () => ({
  getCloudflareContext: () => ({ ctx: { waitUntil: vi.fn() } }),
}));
vi.mock('@/lib/app-release-status.server', () => ({
  getBetaReleaseStatuses: async () => ({}),
}));
vi.mock('@/lib/mobile-store-listings.server', () => ({
  getMobileStoreListings: async () => ({
    ios: { store: null, betaUrl: null },
    android: { store: null, betaUrl: null },
  }),
}));
vi.mock('./new-desktop.server', () => ({
  getNewDesktop: vi.fn(async () => null),
}));
vi.mock('@/lib/desktop-downloads.server', () => ({
  getDesktopRelease: vi.fn(async () => null),
  getSavedDesktopRelease: async () => null,
}));
import { getDesktopRelease } from '@/lib/desktop-downloads.server';
import { getNewDesktop } from './new-desktop.server';
import { GET } from './route';

const image = {
  name: 'Tuturuuu-Nightly-macos-arm64.dmg',
  size: 1048577,
  sha256: 'a'.repeat(64),
};
const zip = { ...image, name: 'Tuturuuu-Nightly-macos-arm64.zip' };
const record = {
  version: '1.1.26122901',
  build: 26122901,
  app: 'com.tuturuuu.desktop.nightly',
  name: 'Tuturuuu (Nightly)',
  processor: 'arm64',
  macos: '13.0',
  published: '2026-12-30T03:04:05Z',
  commit: 'b'.repeat(40),
  files: { image, zip },
};

async function page(
  locale: 'en' | 'vi',
  query = '?channel=nightly',
  agent = 'Windows NT 10.0; Win64; x64'
) {
  const response = await GET(
    new Request(`https://tuturuuu.com/${locale}/download${query}`, {
      headers: { 'user-agent': agent },
    }),
    { params: Promise.resolve({ locale }) }
  );
  return new DOMParser().parseFromString(await response.text(), 'text/html');
}
async function render(doc: Document, response: Response, size = image.size) {
  const read = vi
    .fn(
      async () =>
        new Response(null, { headers: { 'content-length': String(size) } })
    )
    .mockResolvedValueOnce(response);
  await new Function('document', 'fetch', 'return ' + nightlyScript)(doc, read);
  expect(read).toHaveBeenCalledWith(
    '/desktop/nightly/latest.json',
    expect.objectContaining({
      credentials: 'omit',
      cache: 'no-store',
      redirect: 'error',
    })
  );
}

describe.each(['en', 'vi'] as const)('%s desktop channels', (locale) => {
  const copy = messages[locale].desktop_download.channel;
  it('renders only the public Nightly file and keeps unsupported systems explicit', async () => {
    vi.clearAllMocks();
    const doc = await page(locale);
    expect(getDesktopRelease).not.toHaveBeenCalled();
    expect(getNewDesktop).not.toHaveBeenCalled();
    expect(doc.querySelector('.dl-channel [aria-current]')?.textContent).toBe(
      copy.nightly
    );
    expect(doc.querySelector('#nightly')?.textContent).toContain(copy.other);
    expect(doc.querySelector('a[download][href]')).toBeNull();
    await render(doc, Response.json(record));
    expect(doc.querySelector('a[download]')?.getAttribute('href')).toBe(
      '/desktop/nightly/1.1.26122901/' + image.name
    );
    expect(doc.querySelector('#nightly code')?.textContent).toBe(image.sha256);
    expect(
      doc
        .querySelector('#nightly [role=status]')
        ?.textContent?.replaceAll('\u00a0', ' ')
    ).toBe(
      locale === 'en'
        ? '29 Dec 2026 · 2 MB · Apple silicon, macOS 13 or later'
        : '29 thg 12, 2026 · 2 MB · Apple silicon, macOS 13 trở lên'
    );
    expect(doc.querySelector('#nightly .dl-in p')?.textContent).toBe(
      'Nightly 1.1.26122901'
    );
    expect(doc.querySelector('#nightly [hidden]')).toBeNull();
    expect(
      doc.querySelector(
        'a[href*="/desktop/download/"],a[href*="releases/download/"]'
      )
    ).toBeNull();
  });
  it('says that VoiceOver has gaps before it offers the download', async () => {
    const doc = await page(locale);
    const hint = doc.querySelector('#nightly .dl-hint');
    const download = doc.querySelector('#nightly a[download]');
    expect(hint?.textContent).toBe(copy.voiceover);
    expect(copy.voiceover).toContain('VoiceOver');
    expect(hint?.closest('[hidden]')).not.toBeNull();
    await render(doc, Response.json(record));
    expect(hint?.closest('[hidden]')).toBeNull();
    expect(
      hint!.compareDocumentPosition(download!) &
        Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
  });
  it('says which version has to be replaced by hand once', async () => {
    const doc = await page(locale);
    const hints = [...doc.querySelectorAll('#nightly .dl-hint')];
    const hint = hints.find((one) => one.textContent === copy.replace_once);
    expect(copy.replace_once).toContain('1.1.26123102');
    expect(hint?.closest('[hidden]')).not.toBeNull();
    await render(doc, Response.json(record));
    expect(hint?.closest('[hidden]')).toBeNull();
  });
  it('checks the image size and skips the Mac listing on an iPad', async () => {
    const doc = await page(locale);
    await render(doc, Response.json(record), 1);
    expect(doc.querySelector('a[download][href]')).toBeNull();
    const ipad = await page(
      locale,
      undefined,
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)'
    );
    const read = vi.fn();
    await new Function(
      'document',
      'fetch',
      'navigator',
      'return ' + nightlyScript
    )(ipad, read, { maxTouchPoints: 5 });
    expect(read).not.toHaveBeenCalled();
    expect(ipad.querySelector('[role=status]')?.textContent).toBe(copy.other);
  });
  it('keeps the installer hidden when the listing times out', async () => {
    const doc = await page(locale);
    const read = vi
      .fn()
      .mockRejectedValue(new DOMException('Timeout', 'TimeoutError'));
    await new Function('document', 'fetch', 'return ' + nightlyScript)(
      doc,
      read
    );
    expect(read).toHaveBeenCalledTimes(1);
    expect(doc.querySelector('#nightly [role=status]')?.textContent).toBe(
      copy.missing
    );
    expect(doc.querySelector('a[download][href]')).toBeNull();
  });
  it('keeps Stable selected by default', async () => {
    const doc = await page(locale, '');
    expect(doc.querySelector('.dl-channel [aria-current]')?.textContent).toBe(
      copy.stable
    );
    expect(doc.querySelector('#nightly')).toBeNull();
  });
  it('refuses missing, oversized, malformed or foreign files without a fallback', async () => {
    for (const response of [
      new Response(null, { status: 404 }),
      new Response('x'.repeat(16385)),
      new Response('{'),
      ...[
        { app: 'com.tuturuuu.desktop' },
        { name: 'Tuturuuu' },
        { processor: 'x64' },
        { version: '../1.0.0' },
        { build: 0 },
        { build: 26122902 },
        { version: '1.1.26122900', build: 26122900 },
        { version: '1.1.26022901', build: 26022901 },
        { version: '1.1.26130101', build: 26130101 },
        { published: 'yesterday' },
        { commit: 'x' },
        { files: { image } },
        { files: { image: { ...image, name: 'stable.dmg' }, zip } },
        { files: { image: { ...image, sha256: 'bad' }, zip } },
      ].map((change) => Response.json({ ...record, ...change })),
    ]) {
      const doc = await page(locale);
      await render(doc, response);
      expect(doc.querySelector('#nightly [role=status]')?.textContent).toBe(
        copy.missing
      );
      expect(doc.querySelector('a[download][href]')).toBeNull();
    }
  });
});
