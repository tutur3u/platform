import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import en from '../../../../messages/en.json';
import vi_ from '../../../../messages/vi.json';

vi.mock('next-intl/server', () => ({
  getTranslations: vi.fn(
    async ({ locale, namespace }: { locale: string; namespace: string }) => {
      const messages = (locale === 'vi' ? vi_ : en) as unknown as Record<
        string,
        Record<string, string>
      >;
      return (key: string) => {
        const value = messages[namespace]?.[key];
        if (!value) throw new Error(`Missing ${namespace}.${key}`);
        return value;
      };
    }
  ),
}));

vi.mock('@/i18n/routing', () => ({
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

vi.mock('@tuturuuu/ui/custom/tuturuuu-logo', () => ({
  TUTURUUU_LOCAL_LOGO_URL: '/media/logos/transparent.png',
  TuturuuLogo: () => <span data-testid="logo" />,
}));

import SocialsPage from './page';

async function render(locale: string) {
  return renderToStaticMarkup(
    await SocialsPage({ params: Promise.resolve({ locale }) })
  );
}

const PHONE_PATTERN = /(?:\+?84|\b0)[\s.-]?\d{2,3}[\s.-]?\d{3}[\s.-]?\d{3,4}/;

describe('socials page', () => {
  it.each(['en', 'vi'])('publishes no phone number (%s)', async (locale) => {
    const html = await render(locale);

    expect(html).not.toMatch(/tel:/i);
    expect(html).not.toMatch(PHONE_PATTERN);
    expect(html.toLowerCase()).not.toContain('phone');
    expect(html.toLowerCase()).not.toContain('điện thoại');
  });

  it.each([
    ['en', 'Your intelligent workspace, all in one place.', 'Follow us'],
    ['vi', 'Không gian làm việc thông minh, gói gọn một nơi.', 'Theo dõi'],
  ])('renders the localized copy (%s)', async (locale, tagline, follow) => {
    const html = await render(locale);

    expect(html).toContain(tagline);
    expect(html).toContain(follow);
  });

  it('links each social profile in a new tab without an opener', async () => {
    const html = await render('en');

    for (const href of [
      'https://www.facebook.com/share/1EMfKtHHwF/',
      'https://www.instagram.com/tutu.ruuu',
      'https://www.linkedin.com/company/tuturuuu/posts/',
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
    const html = await render('en');

    expect(html).toContain('href="mailto:phucvo@tuturuuu.com"');
    expect(html.match(/href="mailto:/g)).toHaveLength(1);
    expect(html).toContain('aria-label="Copy email address"');
  });
});
