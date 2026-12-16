// @vitest-environment jsdom
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { NextRequest } from 'next/server';
import { describe, expect, it } from 'vitest';
import { handleLocale } from '@/lib/locale-proxy';
import { GET } from './route';

async function visit(cookie: string, search = '') {
  const req = new NextRequest(`https://tuturuuu.com/home/new${search}`, {
    headers: { cookie: `NEXT_LOCALE=${cookie}` },
  });
  const rewrite = handleLocale({ req }).headers.get('x-middleware-rewrite');
  if (!rewrite) throw new Error('Expected a locale rewrite');
  const locale = new URL(rewrite).pathname.split('/')[1]!;
  return GET(req, { params: Promise.resolve({ locale }) });
}

describe('field guide landing document', () => {
  it('keeps negotiated documents out of shared caches for both preferences', async () => {
    const bodies = new Set<string>();
    for (const locale of ['vi', 'en']) {
      const response = await visit(locale);
      expect(response.status).toBe(200);
      expect(response.headers.get('cache-control')).toBe('private, max-age=0');
      expect(response.headers.get('content-language')).toBe(locale);
      expect(response.headers.has('set-cookie')).toBe(false);
      const html = await response.text();
      expect(html).toContain(`<html lang="${locale}">`);
      bodies.add(html);
    }
    expect(bodies.size).toBe(2);
  });

  it.each(['en', 'vi'])(
    'renders %s with working links and no client dependencies',
    async (locale) => {
      const html = await (await visit(locale)).text();
      const document = new DOMParser().parseFromString(html, 'text/html');
      expect(document.querySelectorAll('main h1')).toHaveLength(1);
      expect(
        document.querySelector('script,iframe,[onclick],link[rel="stylesheet"]')
      ).toBeNull();
      expect(document.querySelector('main a')?.getAttribute('href')).toBe(
        '/login'
      );
      expect(
        [...document.querySelectorAll('main .pill')].map((a) =>
          a.getAttribute('href')
        )
      ).toEqual(['/login', '/login']);
      for (const a of document.querySelectorAll<HTMLAnchorElement>(
        'a[href^="#"]'
      )) {
        expect(
          document.getElementById(a.getAttribute('href')!.slice(1))
        ).toBeTruthy();
      }
      const change = document.querySelector('header a[hreflang]')!;
      const other = await visit(locale, change.getAttribute('href')!);
      expect(other.headers.get('content-language')).toBe(
        locale === 'en' ? 'vi' : 'en'
      );
      for (const element of document.querySelectorAll(
        'img,link[rel="preload"]'
      )) {
        const path =
          element.getAttribute('src') ?? element.getAttribute('href')!;
        expect(path).toMatch(/^\/(?!\/)/);
        const bytes = readFileSync(`public${path}`);
        if (path.endsWith('.woff2'))
          expect(path).toContain(
            createHash('sha256').update(bytes).digest('hex').slice(0, 12)
          );
      }
      expect(gzipSync(html).length).toBeLessThan(16 * 1024);
    }
  );

  it('ignores unsupported language selectors without reflecting them', async () => {
    const response = await visit('vi', '?lang=%3Cscript%3E');
    expect(response.headers.get('content-language')).toBe('vi');
    expect(await response.text()).not.toContain('<script>');
  });
});
