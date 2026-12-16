// @vitest-environment jsdom
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import {
  WORKSPACE_CATALOG_VERSION,
  workspaceCatalogOffers,
} from '@tuturuuu/payment-core/public-prices';
import {
  PLAN_QUOTAS,
  type VersionedPlanTier,
} from '@tuturuuu/utils/plan-quota-policy';
import { NextRequest } from 'next/server';
import { describe, expect, it } from 'vitest';
import { handleLocale } from '@/lib/locale-proxy';
import { pricing } from '@/components/landing/flagship/pricing';
import { escapeCopy } from '@/components/landing/flagship/copy';
import en from '../../../../../../messages/en.json';
import vi from '../../../../../../messages/vi.json';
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

describe('flagship landing document', () => {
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
      expect(
        document.querySelectorAll('main [data-demo] input').length
      ).toBeGreaterThan(20);
      const ids = Array.from(document.querySelectorAll('[id]'), (el) => el.id);
      expect(new Set(ids).size).toBe(ids.length);
      for (const el of document.querySelectorAll('label[for]')) {
        expect(document.getElementById(el.getAttribute('for')!)?.tagName).toBe(
          'INPUT'
        );
      }
      for (const segment of document.querySelectorAll('svg use')) {
        const target = segment.getAttribute('href')!;
        expect(target).toMatch(/^#/);
        expect(document.getElementById(target.slice(1))).not.toBeNull();
      }
      expect(
        document.querySelector('main img,main video,main form')
      ).toBeNull();
      const starts = document.querySelectorAll(
        '.top .btn.sm,.hero .btn.big,.end .btn.big'
      );
      expect(starts).toHaveLength(3);
      expect(document.querySelectorAll('.follow #tick')).toHaveLength(1);
      expect(document.querySelector('.tick label')?.getAttribute('for')).toBe(
        'tick'
      );
      expect(
        document.querySelector('#td-block')?.hasAttribute('aria-label')
      ).toBe(false);
      expect(
        document.querySelectorAll(
          'details.directory:not([open]),details.compare:not([open])'
        )
      ).toHaveLength(2);
      for (const link of starts) {
        expect(link.getAttribute('href')).toBe(
          '/login?returnUrl=%2Fonboarding'
        );
      }
      for (const a of document.querySelectorAll<HTMLAnchorElement>(
        'a[href^="#"]'
      )) {
        expect(
          document.getElementById(a.getAttribute('href')!.slice(1))
        ).toBeTruthy();
      }
      const change = document.querySelector(
        'header a[hreflang]:not([aria-current])'
      )!;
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
      expect(gzipSync(html).length).toBeLessThan(40 * 1024);
    }
  );

  it.each(['en', 'vi'])(
    'shows seven monthly options in %s without starting checkout',
    async (locale) => {
      const html = await (await visit(locale)).text();
      const doc = new DOMParser().parseFromString(html, 'text/html');
      const plans = Array.from(doc.querySelectorAll('.plan'));
      expect(plans.map((el) => el.querySelector('h3')?.textContent)).toEqual([
        'Free',
        'Plus',
        'Pro',
        'Max',
        'Ultra',
      ]);
      const format = new Intl.NumberFormat(locale).format;
      const rows = doc.querySelectorAll('.compare tbody tr');
      const monthly = workspaceCatalogOffers().filter(
        (offer) => offer.term === 'month'
      );
      expect(WORKSPACE_CATALOG_VERSION).toBe('20261126-v2');
      expect(monthly).toHaveLength(plans.length - 1);
      const rates = plans.map((el, index) => {
        const name = el.querySelector('h3')!.textContent!;
        const tier = name.toUpperCase() as VersionedPlanTier;
        const quota = PLAN_QUOTAS[tier];
        const offer = monthly.find((item) => item.tier === name.toLowerCase());
        const amount = tier === 'FREE' ? 0 : offer!.unitAmount / 100;
        for (const seats of [1, 3, 5, 10]) {
          expect(el.querySelector(`[data-size="${seats}"]`)?.textContent).toBe(
            `$${format(amount * seats)}`
          );
        }
        if (tier !== 'FREE') {
          expect(el.querySelector('ul')?.textContent).toContain(
            `${format(quota.driveGiB)} GiB`
          );
          expect(el.querySelector('ul')?.textContent).toContain(
            format(quota.monthlyAiCredits.credits)
          );
        }
        expect(
          Array.from(
            rows[index]!.querySelectorAll('td'),
            (cell) => cell.textContent
          )
        ).toEqual(
          [
            quota.monthlyAiCredits.credits,
            quota.driveGiB,
            quota.taskBoardsPerWorkspace,
            quota.privateVoiceMonthlySeconds / 60,
            quota.monthlyFormSubmissions,
            quota.monthlyStandardAutomationRuns,
          ].map(format)
        );
        return `${name} $${format(amount * 3)}`;
      });
      expect(doc.querySelectorAll('.compare tbody tr')).toHaveLength(7);
      expect(
        doc.querySelector('.estimate input:checked')?.getAttribute('value')
      ).toBe('1');
      const free = plans[0]!.textContent;
      const firstRow = doc.querySelector('.compare tbody th')!;
      expect(doc.querySelector('#pricing .overline')?.textContent).toBe(
        locale === 'en' ? 'New pricing, coming soon' : 'Sắp có bảng giá mới'
      );
      const currentPrices = doc.querySelector(
        '#pricing .head a[href="/pricing"]'
      )!;
      expect(currentPrices.textContent).toBe(
        locale === 'en' ? 'Check current prices' : 'Xem giá hiện tại'
      );
      expect(
        currentPrices.compareDocumentPosition(plans[0]!) &
          Node.DOCUMENT_POSITION_FOLLOWING
      ).toBeTruthy();
      expect(free).not.toContain('2 GiB');
      expect(firstRow.querySelector('small')?.textContent).toBe(
        locale === 'en' ? 'Upcoming limits' : 'Hạn mức dự kiến'
      );
      expect(
        doc.querySelector('.compare tbody tr:last-child')?.textContent
      ).toContain(
        locale === 'en' ? 'Rates coming soon' : 'Sắp công bố đơn giá'
      );
      expect(doc.querySelectorAll('.extra a[href="/contact"]')).toHaveLength(2);
      expect(plans[0]?.querySelector('a')?.getAttribute('href')).toBe(
        '/login?returnUrl=%2Fonboarding'
      );
      expect(doc.querySelectorAll('.estimate output')).toHaveLength(1);
      expect(
        doc.querySelector('.estimate output [data-size="3"]')?.textContent
      ).toBe(rates.join(', '));
      for (const plan of plans.slice(1)) {
        expect(plan.querySelector('.quota-caption')?.textContent).toBe(
          locale === 'en'
            ? 'Upcoming limits per member'
            : 'Hạn mức dự kiến cho mỗi thành viên'
        );
        const link = new URL(
          plan.querySelector('a')!.getAttribute('href')!,
          'https://tuturuuu.com'
        );
        expect(link.pathname).toBe('/login');
        const next = new URL(link.searchParams.get('returnUrl')!);
        expect(next.pathname).toBe('/personal/billing');
        expect(next.search).toBe('');
        expect(plan.querySelector('.availability')?.textContent).toBeTruthy();
      }
    }
  );

  it('only announces availability for a verified matching catalog', () => {
    for (const [locale, messages] of [
      ['en', en],
      ['vi', vi],
    ] as const) {
      const t = escapeCopy(messages.flagship);
      expect(pricing(t, locale, 'another-version')).toContain(t.pricingPreview);
      const doc = new DOMParser().parseFromString(
        pricing(t, locale, WORKSPACE_CATALOG_VERSION),
        'text/html'
      );
      expect(
        doc.querySelector(
          '.quota-caption, .compare tbody th small, a[href="/pricing"]'
        )
      ).toBeNull();
      expect(doc.querySelector('.plan ul')?.textContent).toContain(
        `${PLAN_QUOTAS.FREE.driveGiB} GiB`
      );
      const labels = Array.from(
        doc.querySelectorAll('.plan .availability')
      ).slice(1);
      expect(labels.map((el) => el.textContent)).toEqual(
        Array(4).fill(t.available)
      );
    }
  });

  it('ignores unsupported language selectors without reflecting them', async () => {
    const response = await visit('vi', '?lang=%3Cscript%3E');
    expect(response.headers.get('content-language')).toBe('vi');
    expect(await response.text()).not.toContain('<script>');
  });
});
