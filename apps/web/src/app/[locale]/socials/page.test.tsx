import { CommonFooter } from '@tuturuuu/ui/custom/common-footer';
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import en from '../../../../messages/en.json';
import vi_ from '../../../../messages/vi.json';

type Messages = Record<string, unknown>;

function lookup(messages: Messages, path: string) {
  let node: unknown = messages;
  for (const part of path.split('.')) {
    if (!node || typeof node !== 'object') return undefined;
    node = (node as Messages)[part];
  }
  return typeof node === 'string' ? node : undefined;
}

function translator(locale: string, namespace?: string) {
  const messages = (locale === 'vi' ? vi_ : en) as Messages;
  return (key: string) => {
    const path = namespace ? `${namespace}.${key}` : key;
    const value = lookup(messages, path);
    if (!value) throw new Error(`Missing ${locale}:${path}`);
    return value;
  };
}

vi.mock('next-intl/server', () => ({
  getTranslations: vi.fn(
    async ({ locale, namespace }: { locale: string; namespace?: string }) =>
      translator(locale, namespace)
  ),
}));

vi.mock('@/i18n/routing', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/i18n/routing')>()),
  Link: ({
    children,
    href,
    locale,
    ...props
  }: {
    children: ReactNode;
    href: string;
    locale?: string;
  }) => (
    <a href={locale === 'vi' ? `/vi${href}` : href} {...props}>
      {children}
    </a>
  ),
}));

vi.mock('next/link', () => ({
  default: ({ children, ...props }: { children: ReactNode; href: string }) => (
    <a {...props}>{children}</a>
  ),
}));

vi.mock('@tuturuuu/ui/custom/tuturuuu-logo', () => ({
  TUTURUUU_LOCAL_LOGO_URL: '/media/logos/transparent.png',
  TuturuuLogo: () => <span data-testid="logo" />,
}));

vi.mock('../(marketing)/marketing-fonts', () => ({
  marketingFontVariables: '',
}));

import { generateMetadata } from './layout';
import SocialsPage from './page';

/**
 * The Vietnamese copyright line publishes the company tax ID (MST), which has
 * the shape of a local mobile number. Only one occurrence of this exact
 * sentence is exempt. It is frozen here rather than read from the catalog, so
 * any edit to the catalog sentence (an added number, a changed ID) is checked
 * like other text and also fails the catalog equality test below.
 */
const PUBLISHED_VI_COPYRIGHT =
  'Bản quyền © 2026 Công ty Cổ phần Tuturuuu (MST: 0318898402) – Mọi quyền được bảo lưu.';

/**
 * Each pattern ends at a non-digit, so sentence punctuation after a number
 * (`0912345678.`) still matches; only a digit or a decimal continuation
 * (`.5`) extends the run.
 */
const PHONE_PATTERNS = [
  // International: +1 415 555 0100, +84 (90) 123-4567, +44 20 7946 0958
  /\+\d{1,3}[\s.()-]*(?:\d[\s.()-]*){6,14}\d/u,
  // Vietnamese local: 0901234567, 090 123 4567, 028.3812.3456
  /(?<!\d|\d\.)0\d{1,3}(?:[\s.-]?\d){7,9}(?!\d|\.\d)/u,
  // North American local: (415) 555-0100, 415-555-0100, 415.555.0100
  /\(\d{3}\)\s?\d{3}[\s.-]\d{4}(?!\d|\.\d)|(?<!\d|\d\.)\d{3}[\s.-]\d{3}[\s.-]\d{4}(?!\d|\.\d)/u,
  // Any other bare run of nine or more digits
  /\d{9,}/u,
];

const PHONE_LABEL =
  /\b(?:phone|telephone|hotline|whatsapp|zalo)\b|điện thoại|\bsđt\b/i;

/** Geometry and styling attributes carry digit runs that are not text. */
const NON_TEXT_ATTRIBUTES = new Set([
  'class',
  'd',
  'points',
  'style',
  'viewBox',
]);

/** Visible text plus attribute values, so hrefs and meta content count too. */
function publicText(html: string) {
  const attributes = [...html.matchAll(/\s([\w:-]+)="([^"]*)"/g)]
    .filter((match) => !NON_TEXT_ATTRIBUTES.has(match[1] ?? ''))
    .map((match) => match[2]);
  const text = html.replace(/<[^>]*>/g, ' ');
  return [text, ...attributes]
    .join(' \n ')
    .replaceAll('&amp;', '&')
    .replace(PUBLISHED_VI_COPYRIGHT, '');
}

function expectNoPhone(source: string) {
  expect(source).not.toMatch(/tel:/i);
  const text = publicText(source);
  for (const pattern of PHONE_PATTERNS) expect(text).not.toMatch(pattern);
  expect(text).not.toMatch(PHONE_LABEL);
}

async function renderPage(locale: string) {
  return renderToStaticMarkup(
    await SocialsPage({ params: Promise.resolve({ locale }) })
  );
}

function renderFooter(locale: string) {
  return renderToStaticMarkup(
    <CommonFooter devMode={false} t={translator(locale)} />
  );
}

describe('phone guard', () => {
  it.each([
    '+1 415 555 0100',
    '+14155550100',
    '+84 901 234 567',
    '+84 (90) 123-4567',
    '+44 20 7946 0958',
    '0901234567',
    '090 123 4567',
    '028.3812.3456',
    '(415) 555-0100',
    '415-555-0100',
    '0912345678.',
    '0912345678,',
    '090 123 4567.',
    '+1 415 555 0100.',
    '(415) 555-0100.',
    '415.555.0100.',
    'Liên hệ qua số 090 123 4567.',
    '415 555 0100',
    '415 555 0100.',
    'MST: 0318898402',
    'MST: 03188984029',
    'MST: 0318898402123',
    '1MST: 0318898402',
    'MST: 0318898402.5',
  ])('detects %s', (sample) => {
    expect(() => expectNoPhone(`<p>Call ${sample} today</p>`)).toThrow();
  });

  it.each([
    '<a href="tel:+15550100">Call</a>',
    '<a href="TEL:0901234567">Call</a>',
    '<p>Phone</p>',
    '<p>Điện thoại</p>',
  ])('detects %s', (sample) => {
    expect(() => expectNoPhone(sample)).toThrow();
  });

  it('exempts exactly the Vietnamese catalog copyright sentence', () => {
    expect((vi_ as { common: { copyright: string } }).common.copyright).toBe(
      PUBLISHED_VI_COPYRIGHT
    );
  });

  it.each([
    `<p>${PUBLISHED_VI_COPYRIGHT}</p>`,
    `<p>2026-12-04 · v1.61.0</p><footer>${PUBLISHED_VI_COPYRIGHT}</footer>`,
  ])('allows dates, versions and one copyright sentence: %s', (sample) => {
    expect(() => expectNoPhone(sample)).not.toThrow();
  });

  it.each([
    [
      'a second copyright sentence',
      `<p>${PUBLISHED_VI_COPYRIGHT}</p><p>${PUBLISHED_VI_COPYRIGHT}</p>`,
    ],
    [
      'a longer ID inside the sentence',
      `<p>${PUBLISHED_VI_COPYRIGHT.replace('0318898402', '03188984029')}</p>`,
    ],
    [
      'a mobile number appended to the sentence',
      `<p>${PUBLISHED_VI_COPYRIGHT.replace('bảo lưu.', 'bảo lưu. 0912345678')}</p>`,
    ],
    [
      'the ID outside the sentence',
      `<p>${PUBLISHED_VI_COPYRIGHT}</p><p>Gọi 0318898402.</p>`,
    ],
  ])('detects %s', (_case, sample) => {
    expect(() => expectNoPhone(sample)).toThrow();
  });

  it('detects a Vietnamese mobile number in the Vietnamese page body', async () => {
    const html = await renderPage('vi');
    expect(() => expectNoPhone(html)).not.toThrow();
    const withPhone = html.replace(
      '</main>',
      '<p>Gọi cho chúng tôi: 0912345678.</p></main>'
    );
    expect(withPhone).not.toBe(html);
    expect(() => expectNoPhone(withPhone)).toThrow();
  });
});

describe('socials page', () => {
  it.each(['en', 'vi'])('publishes no phone number (%s)', async (locale) => {
    expectNoPhone(await renderPage(locale));
  });

  it.each(['en', 'vi'])(
    'keeps the metadata free of phone numbers (%s)',
    async (locale) => {
      const metadata = await generateMetadata({
        params: Promise.resolve({ locale }),
      });

      expect(metadata.title).toBeTruthy();
      expect(metadata.description).toBeTruthy();
      expect(metadata.openGraph?.title).toBe(metadata.title);
      expectNoPhone(JSON.stringify(metadata));
    }
  );

  it.each([
    ['en', 'Your intelligent workspace, all in one place.', 'Follow us'],
    ['vi', 'Không gian làm việc thông minh, gói gọn một nơi.', 'Theo dõi'],
  ])('renders the localized copy (%s)', async (locale, tagline, follow) => {
    const html = await renderPage(locale);

    expect(html).toContain(tagline);
    expect(html).toContain(follow);
  });

  it('links each social profile in a new tab without an opener', async () => {
    const html = await renderPage('en');

    for (const href of [
      'https://www.facebook.com/tuturuuu',
      'https://www.instagram.com/tutu.ruuu',
      'https://www.linkedin.com/company/tuturuuu/',
    ]) {
      const anchor = html.match(
        new RegExp(`<a[^>]*href="${href.replaceAll('.', '\\.')}"[^>]*>`)
      )?.[0];
      expect(anchor).toBeDefined();
      expect(anchor).toContain('rel="noopener noreferrer"');
      expect(anchor).toContain('target="_blank"');
    }
  });

  it('offers only the CEO email, as a mailto link', async () => {
    const html = await renderPage('en');

    expect(html).toContain('href="mailto:phucvo@tuturuuu.com"');
    expect(html.match(/href="mailto:/g)).toHaveLength(1);
    expect(html).toContain('id="socials-ceo-email"');
    expect(html).toContain('aria-label="Copy email address"');
  });
});

describe('marketing footer', () => {
  it.each(['en', 'vi'])(
    'publishes no phone number and links the socials (%s)',
    (locale) => {
      const html = renderFooter(locale);

      expectNoPhone(html);
      expect(html).toContain('href="https://tuturuuu.com/socials"');
      for (const href of [
        'https://www.facebook.com/tuturuuu',
        'https://www.instagram.com/tutu.ruuu',
        'https://www.linkedin.com/company/tuturuuu/',
      ]) {
        expect(html).toContain(`href="${href}"`);
      }
    }
  );
});
