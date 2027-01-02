// @vitest-environment jsdom
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { CURRENT_MONTHLY_SEAT_PRICES } from '@tuturuuu/payment-core/public-prices';
import {
  PLAN_LIMITS,
  planState,
  SHOWN_FREE_MEMBER_LIMIT,
} from '@tuturuuu/utils/plan-limits';
import type { VersionedPlanTier } from '@tuturuuu/utils/plan-quota-policy';
import { describe, expect, it } from 'vitest';
import { render } from '@/components/landing/flagship/document';
import en from '../../../../../messages/en.json';
import vi from '../../../../../messages/vi.json';
import { GET } from './route';

const visit = (locale: string) =>
  GET(new Request('https://tuturuuu.com/'), {
    params: Promise.resolve({ locale }),
  });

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

  it.each([
    ['en', 'https://tuturuuu.com/'],
    ['vi', 'https://tuturuuu.com/vi'],
  ])('names %s at its own address and shows the plans', async (locale, url) => {
    const html = await (await visit(locale)).text();
    const doc = new DOMParser().parseFromString(html, 'text/html');
    expect(
      doc.querySelector('link[rel="canonical"]')?.getAttribute('href')
    ).toBe(url);
    expect(
      doc.querySelectorAll('link[rel="alternate"][hreflang]')
    ).toHaveLength(3);
    expect(
      doc.querySelector('meta[property="og:url"]')?.getAttribute('content')
    ).toBe(url);
    expect(html).not.toContain('/home/new');
    const data = JSON.parse(
      doc.querySelector('script[type="application/ld+json"]')!.textContent!
    );
    expect(data['@graph'][2].url).toBe(url);
    expect(doc.querySelector('#pricing')).not.toBeNull();
    expect(doc.querySelector('#products')).not.toBeNull();
    expect(
      Array.from(doc.querySelectorAll('header .lang a'), (a) =>
        a.getAttribute('href')
      )
    ).toEqual(['/en', '/vi', '/en', '/vi']);
  });

  it('opens /pricing for Pricing when a page is built without plans', () => {
    const doc = new DOMParser().parseFromString(
      render('en', 'hidden'),
      'text/html'
    );
    expect(doc.querySelector('#pricing,.plan,.compare')).toBeNull();
    expect(doc.querySelectorAll('header a[href="/pricing"]')).toHaveLength(2);
  });

  it.each([
    ['en', 'hidden'],
    ['en', 'shown'],
    ['vi', 'hidden'],
    ['vi', 'shown'],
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
      expect(
        document.querySelectorAll('script:not([type="application/ld+json"])')
      ).toHaveLength(1);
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
      expect(gzipSync(html).length).toBeLessThan(48 * 1024);
    }
  );

  it('leads with the new prices once the plans are live', () => {
    const doc = new DOMParser().parseFromString(
      render('en', 'shown', () => 'live'),
      'text/html'
    );
    expect(
      Array.from(
        doc.querySelectorAll('.personal .amt strong,.professional .amt strong'),
        (el) => el.textContent
      )
    ).toEqual(['$0', '$10', '$20', '$100', '$200']);
    expect(doc.querySelector('.next,.scale,.compare small')).toBeNull();
    expect(
      doc.querySelectorAll('.personal a.btn,.professional a.btn')
    ).toHaveLength(5);
  });

  it.each(['en', 'vi'] as const)(
    'shows the announced plans in %s with nothing to buy yet',
    (locale) => {
      const doc = new DOMParser().parseFromString(render(locale), 'text/html');
      const { flagship: t } = locale === 'en' ? en : vi;
      const format = new Intl.NumberFormat(locale).format;
      const names = (group: string) =>
        Array.from(
          doc.querySelectorAll(`.plans.${group} .plan h3`),
          (el) => el.textContent
        );
      expect(names('personal')).toEqual(['Free', 'Plus', 'Pro']);
      expect(names('professional')).toEqual(['Max', 'Ultra']);
      expect(names('business')).toEqual([t.business, t.payg, 'Enterprise']);
      const cards = Array.from(
        doc.querySelectorAll('.personal .plan,.professional .plan')
      );
      for (const card of cards) {
        const name = card.querySelector('h3')!.textContent!;
        const tier = name.toUpperCase() as VersionedPlanTier;
        const limits = PLAN_LIMITS[tier];
        expect(planState(tier)).toBe('upcoming');
        const onSale = tier === 'PLUS' || tier === 'PRO';
        const today = onSale
          ? CURRENT_MONTHLY_SEAT_PRICES[tier === 'PLUS' ? 'plus' : 'pro'] / 100
          : limits.monthlyUsd;
        expect(card.querySelector('.amt strong')?.textContent).toBe(
          `$${format(today)}`
        );
        expect(card.querySelector('.amt .next')?.textContent).toBe(
          onSale ? `${t.upcoming} $${format(limits.monthlyUsd)}` : undefined
        );
        expect(card.querySelector('.plan-name span')?.textContent).toBe(
          tier === 'FREE' || onSale ? t.previewQuotas : t.upcoming
        );
        expect(card.querySelector('.holds strong')?.textContent).toBe(
          format(limits.aiCredits)
        );
        const list = card.querySelector('ul')!.textContent;
        expect(list).toContain(`${format(limits.driveGiB)} GiB`);
        expect(list).toContain(
          `${format(limits.meetPersonMinutes)} ${t.meetMinutes}`
        );
        // Only Free can be started; nothing else is for sale from here.
        expect(
          Array.from(card.querySelectorAll('a'), (a) => a.getAttribute('href'))
        ).toEqual(tier === 'FREE' ? ['/login?returnUrl=%2Fonboarding'] : []);
      }
      expect(cards[0]!.querySelector('ul')!.textContent).toContain(
        `${format(PLAN_LIMITS.FREE.driveGiB)} GiB · Drive ${t.perWorkspace}`
      );
      expect(SHOWN_FREE_MEMBER_LIMIT).toBeNull();
      expect(cards[0]!.textContent).not.toMatch(/members|thành viên/);
      expect(
        Array.from(doc.querySelectorAll('.plans.business a'), (el) =>
          el.getAttribute('href')
        )
      ).toEqual(['/contact', '/contact', '/contact']);
      expect(
        Array.from(doc.querySelectorAll('.compare tbody tr'), (row) =>
          Array.from(row.querySelectorAll('td'), (td) => td.textContent).slice(
            0,
            3
          )
        ).slice(0, 6)
      ).toEqual(
        (['FREE', 'PLUS', 'PRO', 'MAX', 'ULTRA', 'BUSINESS'] as const).map(
          (tier) =>
            [
              PLAN_LIMITS[tier].aiCredits,
              PLAN_LIMITS[tier].driveGiB,
              PLAN_LIMITS[tier].meetPersonMinutes,
            ].map(format)
        )
      );
    }
  );
});
