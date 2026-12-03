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
 * The company tax ID the Vietnamese copyright line publishes on purpose. It
 * has the shape of a local mobile number, so it is removed by its exact label
 * before the phone check and cannot hide any other number.
 */
const PUBLISHED_TAX_ID = 'MST: 0318898402';

const PHONE_PATTERNS = [
  // International: +1 415 555 0100, +84 (90) 123-4567, +44 20 7946 0958
  /\+\d{1,3}[\s.()-]*(?:\d[\s.()-]*){6,14}\d/,
  // Vietnamese local: 0901234567, 090 123 4567, 028.3812.3456
  /(?<![\d.])0\d{1,3}(?:[\s.-]?\d){7,9}(?![\d.])/,
  // North American local: (415) 555-0100, 415-555-0100, 415.555.0100
  /\(\d{3}\)\s?\d{3}[\s.-]\d{4}|(?<!\d)\d{3}[.-]\d{3}[.-]\d{4}(?!\d)/,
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
    .replaceAll(PUBLISHED_TAX_ID, '');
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

  it('ignores dates, years and the published tax ID', () => {
    expect(() =>
      expectNoPhone(
        `<p>© 2026 Tuturuuu (${PUBLISHED_TAX_ID}) · 2026-12-04 · v1.61.0</p>`
      )
    ).not.toThrow();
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
