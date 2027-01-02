// @vitest-environment jsdom
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import {
  CURRENT_MONTHLY_SEAT_PRICES,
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
import { render } from '@/components/landing/flagship/document';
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

  it('leaves the plans out until their prices and limits are final', async () => {
    for (const locale of ['en', 'vi']) {
      const html = await (await visit(locale)).text();
      const document = new DOMParser().parseFromString(html, 'text/html');
      expect(document.querySelector('#pricing,.plan,.compare')).toBeNull();
      expect(document.querySelector('a[href="#pricing"]')).toBeNull();
      expect(
        document.querySelectorAll('header a[href="/pricing"]')
      ).toHaveLength(2);
    }
  });

  it.each([
    ['en', 'hidden'],
    ['en', 'upcoming'],
    ['en', 'live'],
    ['vi', 'hidden'],
    ['vi', 'upcoming'],
    ['vi', 'live'],
  ] as const)(
    'renders %s with plans %s, working links and no client dependencies',
    async (locale, plans) => {
      const html = render(locale, plans);
      const document = new DOMParser().parseFromString(html, 'text/html');
      expect(document.querySelectorAll('main h1')).toHaveLength(1);
      expect(
        document.querySelector(
          'script[src],iframe,[onclick],link[rel="stylesheet"]'
        )
      ).toBeNull();
      expect(document.querySelectorAll('script')).toHaveLength(1);
      expect(document.querySelectorAll('[data-scene]')).toHaveLength(
        plans === 'hidden' ? 1 : 2
      );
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
      ).toHaveLength(plans === 'hidden' ? 1 : 2);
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
      expect(gzipSync(html).length).toBeLessThan(42 * 1024);
    }
  );

  it('leads with the catalog prices once they are in force', () => {
    const doc = new DOMParser().parseFromString(
      render('en', 'live'),
      'text/html'
    );
    const prices = Array.from(
      doc.querySelectorAll('.personal .amt strong,.professional .amt strong'),
      (el) => el.textContent
    );
    const format = new Intl.NumberFormat('en').format;
    const coming = ['plus', 'pro', 'max', 'ultra'].map((tier) => {
      const offer = workspaceCatalogOffers().find(
        (item) => item.term === 'month' && item.tier === tier
      );
      return `$${format(offer!.unitAmount / 100)}`;
    });
    expect(prices).toEqual(['$0', ...coming]);
    expect(doc.querySelector('.next,.scale')).toBeNull();
  });

  it.each(['en', 'vi'] as const)(
    'groups the plans by audience in %s without starting checkout',
    (locale) => {
      const html = render(locale, 'upcoming');
      const doc = new DOMParser().parseFromString(html, 'text/html');
      const names = (group: string) =>
        Array.from(
          doc.querySelectorAll(`.plans.${group} .plan h3`),
          (el) => el.textContent
        );
      expect(names('personal')).toEqual(['Free', 'Plus', 'Pro']);
      expect(names('professional')).toEqual(['Max', 'Ultra']);
      const { business, payg } = (locale === 'en' ? en : vi).flagship;
      expect(names('business')).toEqual([business, payg, 'Enterprise']);
      expect(
        Array.from(
          doc.querySelectorAll<HTMLInputElement>('fieldset.switch input'),
          (el) => [el.value, el.checked]
        )
      ).toEqual([
        ['personal', true],
        ['professional', false],
        ['business', false],
      ]);
      const plans = Array.from(
        doc.querySelectorAll('.personal .plan,.professional .plan')
      );
      const format = new Intl.NumberFormat(locale).format;
      const rows = doc.querySelectorAll('.compare tbody tr');
      const monthly = workspaceCatalogOffers().filter(
        (offer) => offer.term === 'month'
      );
      expect(WORKSPACE_CATALOG_VERSION).toBe('20261126-v2');
      expect(monthly).toHaveLength(plans.length - 1);
      for (const [index, el] of plans.entries()) {
        const name = el.querySelector('h3')!.textContent!;
        const tier = name.toUpperCase() as VersionedPlanTier;
        const quota = PLAN_QUOTAS[tier];
        const offer = monthly.find((item) => item.tier === name.toLowerCase());
        const coming = tier === 'FREE' ? 0 : offer!.unitAmount / 100;
        const onSale = tier === 'PLUS' || tier === 'PRO';
        const amount = onSale
          ? CURRENT_MONTHLY_SEAT_PRICES[tier === 'PLUS' ? 'plus' : 'pro'] / 100
          : coming;
        const upcoming = locale === 'en' ? 'Upcoming' : 'Sắp áp dụng';
        expect(el.querySelector('.amt strong')?.textContent).toBe(
          `$${format(amount)}`
        );
        expect(el.querySelector('.amt .next')?.textContent).toBe(
          onSale ? `${upcoming} $${format(coming)}` : undefined
        );
        expect(el.querySelector('.holds .next')?.textContent).toBe(
          onSale ? upcoming : undefined
        );
        expect(el.querySelector('.holds strong')?.textContent).toBe(
          format(quota.monthlyAiCredits.credits)
        );
        expect(el.querySelector('.plan-name span')?.textContent).toBe(
          tier === 'FREE' || onSale ? undefined : upcoming
        );
        if (tier === 'MAX' || tier === 'ULTRA') {
          expect(el.querySelector('ul')?.textContent).toContain(
            `${format(quota.driveGiB)} GiB`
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
      }
      expect(doc.querySelectorAll('.compare tbody tr')).toHaveLength(8);
      const free = plans[0]!.textContent;
      const firstRow = doc.querySelector('.compare tbody th')!;
      expect(doc.querySelector('#pricing .overline')?.textContent).toBe(
        locale === 'en' ? 'New pricing, coming soon' : 'Sắp có bảng giá mới'
      );
      expect(free).not.toContain('2 GiB');
      expect(free).not.toMatch(/members|thành viên/);
      expect(firstRow.querySelector('small')?.textContent).toBe(
        locale === 'en' ? 'Upcoming limits' : 'Hạn mức dự kiến'
      );
      expect(
        doc.querySelector('.compare tbody tr:nth-last-child(2)')?.textContent
      ).toContain(
        locale === 'en' ? 'Rates coming soon' : 'Sắp công bố đơn giá'
      );
      // Nothing in the business group can be bought from here.
      expect(
        Array.from(doc.querySelectorAll('.plans.business a'), (el) =>
          el.getAttribute('href')
        )
      ).toEqual(['/contact', '/contact', '/contact']);
      expect(plans[0]?.querySelector('a')?.getAttribute('href')).toBe(
        '/login?returnUrl=%2Fonboarding'
      );
      expect(
        Array.from(doc.querySelectorAll('.scale'), (el) => el.textContent)
      ).toEqual(
        Array(2).fill(
          locale === 'en'
            ? 'Upcoming limits per member'
            : 'Hạn mức dự kiến cho mỗi thành viên'
        )
      );
      for (const plan of plans.slice(1)) {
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
          '.scale, .today, .compare tbody th small, a[href="/pricing"]'
        )
      ).toBeNull();
      expect(doc.querySelector('.plan ul')?.textContent).toContain(
        `${PLAN_QUOTAS.FREE.driveGiB} GiB`
      );
      const labels = Array.from(
        doc.querySelectorAll(
          '.personal .availability,.professional .availability'
        )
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
