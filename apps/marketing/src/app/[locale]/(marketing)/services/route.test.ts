// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { APP_PUBLIC_PATHS } from '@/constants/public_paths';
import { GET as outsourcing } from '../outsourcing/route';
import { hubCopy, products, projectsFor } from './catalog';
import { SERVICES_COPY, type ServicesLocale } from './copy';
import { GET as services } from './route';

// Public paths use the real locale list. The documents need no Next router.
vi.mock('next-intl/navigation', () => ({ createNavigation: () => ({}) }));

const pages = { services, outsourcing };
type Page = keyof typeof pages;
const visit = (page: Page, locale: string) =>
  pages[page](new Request(`https://tuturuuu.com/${locale}/${page}`), {
    params: Promise.resolve({ locale }),
  });

async function parse(page: Page, locale: ServicesLocale) {
  const response = await visit(page, locale);
  return {
    response,
    document: new DOMParser().parseFromString(
      await response.text(),
      'text/html'
    ),
  };
}

describe.each(['services', 'outsourcing'] as const)('/%s document', (page) => {
  it('keeps English project titles free of Vietnamese diacritics', async () => {
    const { document } = await parse(page, 'en');
    const titles = document.querySelectorAll(
      '#work a[rel~="noopener"] :is(h3,h4)'
    );
    expect(titles).toHaveLength(page === 'services' ? 6 : 11);
    for (const title of titles) {
      expect(title.textContent?.normalize('NFD')).not.toMatch(/[Đđ\p{M}]/u);
    }
  });

  it('rejects other locales', async () => {
    expect((await visit(page, 'fr')).status).toBe(404);
  });

  it.each(['en', 'vi'] as const)(
    'serves %s at a public, noindex URL',
    async (locale) => {
      const { response, document } = await parse(page, locale);
      expect(response.status).toBe(200);
      expect(response.headers.get('content-type')).toBe(
        'text/html; charset=utf-8'
      );
      expect(response.headers.get('content-language')).toBe(locale);
      expect(response.headers.get('x-robots-tag')).toBe('noindex, nofollow');
      expect(response.headers.get('cache-control')).toBe('private, max-age=0');
      expect(document.documentElement.lang).toBe(locale);
      expect(
        document.querySelector('meta[name="robots"]')?.getAttribute('content')
      ).toBe('noindex, nofollow');
      expect(document.title).toBe(
        page === 'services'
          ? hubCopy[locale].title
          : SERVICES_COPY[locale].seo.title
      );
      expect(document.querySelectorAll('main h1')).toHaveLength(1);
      const path = `${locale === 'vi' ? '/vi' : ''}/${page}`;
      expect(APP_PUBLIC_PATHS).toContain(path);
      expect(
        document.querySelector('link[rel="canonical"]')?.getAttribute('href')
      ).toBe(`https://tuturuuu.com${path}`);
      for (const lang of ['en', 'vi']) {
        const anchor = document.querySelector(`a[hreflang="${lang}"]`);
        expect(anchor?.getAttribute('href')).toBe(`/${lang}/${page}`);
        expect(anchor?.getAttribute('aria-current')).toBe(
          lang === locale ? 'page' : null
        );
      }
      expect(
        document.querySelector(
          'script,iframe,form,input,textarea,select,[onclick],link[rel="stylesheet"]'
        )
      ).toBeNull();
      const text = document.body.textContent ?? '';
      expect(text).not.toMatch(/[[\]]|\b(TODO|TBD|lorem)\b/i);
      expect(text).not.toMatch(
        /per hour|Hourly developers|Dedicated team|theo giờ thực tế|Đội ngũ riêng/i
      );
    }
  );

  it.each(['en', 'vi'] as const)(
    'keeps %s links local except for the approved projects',
    async (locale) => {
      const { document } = await parse(page, locale);
      const projects = projectsFor(locale);
      const allowed = new Set([
        `/${locale}/contact`,
        `/${locale}`,
        `/en/${page}`,
        `/vi/${page}`,
        ...(page === 'services'
          ? [
              `/${locale}/outsourcing`,
              `/${locale}/pricing`,
              ...products.map((slug) => `/${locale}/products/${slug}`),
            ]
          : [`/${locale}/services`]),
        ...projects.map(([, , url]) => url),
      ]);
      for (const anchor of document.querySelectorAll('a[href]')) {
        const href = anchor.getAttribute('href')!;
        if (href.startsWith('#'))
          expect(document.getElementById(href.slice(1))).not.toBeNull();
        else expect(allowed).toContain(href);
      }
      expect(document.querySelector('#contact a')?.getAttribute('href')).toBe(
        `/${locale}/contact`
      );
      const work = Array.from(
        document.querySelectorAll('#work a[rel~="noopener"]')
      );
      expect(work).toHaveLength(page === 'services' ? 6 : 11);
      expect(new Set(work.map((card) => card.getAttribute('href'))).size).toBe(
        work.length
      );
      for (const [i, card] of work.entries()) {
        const [key, name, url] = projects[i]!;
        expect(card.getAttribute('href')).toBe(url);
        expect(card.querySelector('h3,h4')?.textContent).toBe(name);
        expect(card.querySelector('p')?.textContent).toBe(
          hubCopy[locale].projects[key]
        );
        expect(card.querySelector('img,video,picture')).toBeNull();
      }
    }
  );
});

it('localizes every product pill and the landing page offer in Vietnamese', async () => {
  const en = (await parse('services', 'en')).document;
  const vi = (await parse('services', 'vi')).document;
  const pills = vi.querySelectorAll('#suite a[href^="/vi/products/"]');
  expect(pills).toHaveLength(16);
  for (const pill of pills) {
    const href = pill.getAttribute('href')!.replace('/vi/', '/en/');
    const english = en.querySelector(`#suite a[href="${href}"]`);
    expect(english).not.toBeNull();
    expect(pill.textContent?.trim()).toBeTruthy();
    expect(pill.textContent?.trim()).not.toBe(english?.textContent?.trim());
    expect(pill.textContent).not.toContain('{label}');
  }
  expect(vi.querySelectorAll('#offers article h3')[2]?.textContent).toBe(
    'Trang đích'
  );
});

it.each(['en', 'vi'] as const)(
  'leads with outsourcing and links the %s suite to live pricing',
  async (locale) => {
    const { document } = await parse('services', locale);
    expect(document.querySelector('.hero .btn')?.getAttribute('href')).toBe(
      `/${locale}/outsourcing`
    );
    expect(document.querySelectorAll('#offers article')).toHaveLength(3);
    expect(document.querySelector('#work .more a')?.getAttribute('href')).toBe(
      `/${locale}/outsourcing`
    );
    expect(document.querySelector('#suite h2')?.textContent).toBe(
      hubCopy[locale].suite
    );
    const links = Array.from(document.querySelectorAll('#suite a'), (a) =>
      a.getAttribute('href')
    );
    for (const slug of [
      'tasks',
      'calendar',
      'chat',
      'meet',
      'documents',
      'drive',
      'mail',
      'forms',
      'finance',
      'crm',
      'inventory',
      'ai',
      'lms',
      'qr',
      'storefront',
      'workflows',
    ]) {
      expect(links).toContain(`/${locale}/products/${slug}`);
    }
    expect(links).toContain(`/${locale}/pricing`);
    expect(document.body.textContent).not.toMatch(/\$|triệu|₫|VND|USD/);
    expect(document.querySelector('#packages,#pricing,#faq')).toBeNull();
  }
);

it.each(['en', 'vi'] as const)(
  'keeps the %s consultation and agreed prices on outsourcing',
  async (locale) => {
    const { document } = await parse('outsourcing', locale);
    const text = document.body.textContent ?? '';
    expect(document.querySelector('.hero .btn')?.getAttribute('href')).toBe(
      `/${locale}/contact`
    );
    expect(document.querySelector('.hero .eyebrow')?.getAttribute('href')).toBe(
      `/${locale}/services`
    );
    expect(document.querySelectorAll('#pricing article')).toHaveLength(3);
    expect(document.querySelectorAll('#faq details').length).toBeGreaterThan(0);
    expect(text).toContain(
      locale === 'en' ? 'From $5,800' : 'Từ 150 triệu đồng'
    );
    expect(text).not.toContain(locale === 'en' ? 'triệu' : '$');
    expect(
      Array.from(
        document.querySelectorAll('#packages .big'),
        (p) => p.textContent
      )
    ).toEqual(
      locale === 'en'
        ? ['$800', '$1,800', '$3,500']
        : ['21 triệu đồng', '47 triệu đồng', '91 triệu đồng']
    );
  }
);
