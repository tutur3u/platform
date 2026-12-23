// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { APP_PUBLIC_PATHS } from '@/constants/public_paths';
import { GET as outsourcing } from '../outsourcing/route';
import {
  featuredProjectMedia,
  hubCopy,
  productLabel,
  products,
  projectsFor,
} from './catalog';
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
    const names = document.querySelectorAll(
      page === 'services'
        ? '#work a[rel~="noopener"] .pcard-name'
        : '#work a[rel~="noopener"] h3'
    );
    expect(names).toHaveLength(page === 'services' ? 6 : 11);
    for (const name of names) {
      expect(name.textContent?.normalize('NFD')).not.toMatch(/[Đđ\p{M}]/u);
    }
  });

  it('rejects other locales', async () => {
    expect((await visit(page, 'fr')).status).toBe(404);
  });

  it.each(['en', 'vi'] as const)(
    'serves %s at a public URL with robots, OG and accessibility metadata',
    async (locale) => {
      const { response, document } = await parse(page, locale);
      expect(response.status).toBe(200);
      expect(response.headers.get('content-type')).toBe(
        'text/html; charset=utf-8'
      );
      expect(response.headers.get('content-language')).toBe(locale);
      // /services is indexable; /outsourcing shares the renderer but is not.
      expect(response.headers.get('x-robots-tag')).toBe(
        page === 'services' ? null : 'noindex, nofollow'
      );
      expect(response.headers.get('cache-control')).toBe('private, max-age=0');
      expect(document.documentElement.lang).toBe(locale);
      expect(
        document.querySelector('meta[name="robots"]')?.getAttribute('content')
      ).toBe(page === 'services' ? 'index, follow' : 'noindex, nofollow');
      expect(document.title).toBe(
        page === 'services'
          ? hubCopy[locale].title
          : SERVICES_COPY[locale].seo.title
      );
      expect(
        document
          .querySelector('meta[property="og:image"]')
          ?.getAttribute('content')
      ).toBe(`https://tuturuuu.com/media/services/og-outsource-${locale}.png`);
      expect(
        document
          .querySelector('meta[property="og:title"]')
          ?.getAttribute('content')
      ).toBe(
        page === 'services'
          ? hubCopy[locale].ogTitle
          : SERVICES_COPY[locale].seo.title
      );
      expect(
        document
          .querySelector('meta[name="twitter:card"]')
          ?.getAttribute('content')
      ).toBe('summary_large_image');
      expect(document.querySelectorAll('main h1')).toHaveLength(1);
      expect(document.querySelector('a.skip[href="#main"]')).not.toBeNull();
      for (const section of document.querySelectorAll('main > section')) {
        const labelledBy = section.getAttribute('aria-labelledby');
        expect(labelledBy).toBeTruthy();
        expect(document.getElementById(labelledBy!)).not.toBeNull();
      }
      const path = `${locale === 'vi' ? '/vi' : ''}/${page}`;
      expect(APP_PUBLIC_PATHS).toContain(path);
      expect(
        document.querySelector('link[rel="canonical"]')?.getAttribute('href')
      ).toBe(`https://tuturuuu.com${path}`);
      expect(
        document
          .querySelector('link[rel="alternate"][hreflang="x-default"]')
          ?.getAttribute('href')
      ).toBe(`https://tuturuuu.com/${page}`);
      for (const [lang, prefix] of [
        ['en', ''],
        ['vi', '/vi'],
      ]) {
        expect(
          document
            .querySelector(`link[rel="alternate"][hreflang="${lang}"]`)
            ?.getAttribute('href')
        ).toBe(`https://tuturuuu.com${prefix}/${page}`);
      }
      for (const lang of ['en', 'vi']) {
        const anchor = document.querySelector(`a[hreflang="${lang}"]`);
        expect(anchor?.getAttribute('href')).toBe(
          `${lang === 'vi' ? '/vi' : ''}/${page}`
        );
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
        `/${page}`,
        `/vi/${page}`,
        ...(page === 'services'
          ? [
              `/${locale}/outsourcing`,
              `/${locale}/pricing`,
              ...products.map((slug) => `/${locale}/products/${slug}`),
            ]
          : [`${locale === 'vi' ? '/vi' : ''}/services`]),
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
        expect(card.querySelector('svg')).toBeNull();
        if (page === 'services') {
          const media = featuredProjectMedia[key]!;
          expect(card.querySelector('.pcard-name')?.textContent).toBe(name);
          expect(card.querySelector('h3.pcard-title')?.textContent).toBe(
            hubCopy[locale].projects[key]
          );
          expect(
            card.querySelector('.pcard-media img')?.getAttribute('src')
          ).toBe(media.cover);
          expect(card.querySelector('.pcard-logo')?.getAttribute('src')).toBe(
            media.logo
          );
        } else {
          expect(card.querySelector('h3')?.textContent).toBe(name);
          expect(card.querySelector('p')?.textContent).toBe(
            hubCopy[locale].projects[key]
          );
          expect(card.querySelector('img,video,picture')).toBeNull();
        }
      }
    }
  );
});

it('uses official Tuturuuu product names and logos without trailing arrows on /services', async () => {
  const en = (await parse('services', 'en')).document;
  const vi = (await parse('services', 'vi')).document;
  expect(vi.querySelector('.hero h1')?.textContent).toBe('Tuturuuu Outsource');
  expect(en.querySelector('.hero h1')?.textContent).toBe(
    'Build your next product with Tuturuuu Outsource'
  );
  expect(vi.querySelector('.hero .eyebrow')).toBeNull();
  expect(en.querySelector('.hero .eyebrow')).toBeNull();
  expect(vi.querySelector('section#work > .wrap > h2')?.textContent).toBe(
    hubCopy.vi.work
  );
  const pills = vi.querySelectorAll('#suite a.app-chip[href^="/vi/products/"]');
  expect(pills).toHaveLength(16);
  for (const pill of pills) {
    const href = pill.getAttribute('href')!;
    const slug = href.split('/').at(-1)! as (typeof products)[number];
    expect(pill.textContent?.trim()).toBe(productLabel(slug));
    expect(pill.querySelectorAll('svg')).toHaveLength(1);
    expect(pill.querySelector('.app-ico svg')).not.toBeNull();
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
      `${locale === 'vi' ? '/vi' : ''}/services`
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
