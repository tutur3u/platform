// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { SERVICES_COPY } from './copy';
import { GET } from './route';

const visit = (locale: string) =>
  GET(new Request(`https://tuturuuu.com/${locale}/services`), {
    params: Promise.resolve({ locale }),
  });

async function parse(locale: 'en' | 'vi') {
  const response = await visit(locale);
  const html = await response.text();
  return {
    response,
    html,
    document: new DOMParser().parseFromString(html, 'text/html'),
  };
}

describe('/services document', () => {
  it.each(['en', 'vi'] as const)(
    'serves %s as a noindex page in its language',
    async (locale) => {
      const { response, document } = await parse(locale);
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
      expect(document.title).toBe(SERVICES_COPY[locale].seo.title);
      expect(document.querySelectorAll('main h1')).toHaveLength(1);
    }
  );

  it('rejects other locales', async () => {
    expect((await visit('fr')).status).toBe(404);
  });

  it.each(['en', 'vi'] as const)(
    'ships %s without placeholders, scripts or a form',
    async (locale) => {
      const { document } = await parse(locale);
      const text = document.body.textContent ?? '';
      expect(text).not.toMatch(/[[\]]/);
      expect(text).not.toMatch(/\b(TODO|TBD|lorem)\b/i);
      expect(
        document.querySelector(
          'script,iframe,form,input,textarea,select,[onclick],link[rel="stylesheet"]'
        )
      ).toBeNull();
    }
  );

  it.each(['en', 'vi'] as const)(
    'links %s only to pages that exist and to its own sections',
    async (locale) => {
      const { document } = await parse(locale);
      // Links name their locale, so a remembered preference cannot flip it.
      const allowed = new Set([
        `/${locale}/contact`,
        `/${locale}`,
        '/en/services',
        '/vi/services',
      ]);
      const hrefs = Array.from(document.querySelectorAll('a[href]'), (a) =>
        a.getAttribute('href')
      );
      expect(hrefs.length).toBeGreaterThan(10);
      for (const href of hrefs) {
        if (href?.startsWith('#'))
          expect(document.getElementById(href.slice(1))).not.toBeNull();
        else expect(allowed).toContain(href);
      }
      expect(
        document
          .querySelector(`a[hreflang="${locale}"]`)
          ?.getAttribute('aria-current')
      ).toBe('page');
    }
  );

  it('keeps each language in its own currency', async () => {
    const en = (await parse('en')).document.body.textContent ?? '';
    const vi = (await parse('vi')).document.body.textContent ?? '';
    expect(en).toContain('From $5,800');
    expect(en).not.toContain('triệu');
    expect(vi).toContain('Từ 150 triệu đồng');
    expect(vi).not.toContain('$');
  });

  it('leaves the hourly and dedicated-team offers off the page', async () => {
    for (const locale of ['en', 'vi'] as const) {
      const text = (await parse(locale)).document.body.textContent ?? '';
      expect(text).not.toMatch(
        /per hour|Hourly developers|Dedicated team|theo giờ thực tế|Đội ngũ riêng/i
      );
    }
  });
});
