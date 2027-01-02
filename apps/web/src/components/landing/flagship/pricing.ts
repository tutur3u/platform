import {
  CURRENT_MONTHLY_SEAT_PRICES,
  WORKSPACE_CATALOG_VERSION,
  workspaceCatalogOffers,
} from '@tuturuuu/payment-core/public-prices';
import {
  PLAN_QUOTAS,
  type VersionedPlanTier,
} from '@tuturuuu/utils/plan-quota-policy';
import { getPayBillingUrl } from '@/lib/pay-app-url';
import { check, confetti } from './confetti';
import type { Copy, Locale } from './copy';
import { icon } from './icons';
import { creditJar, serverJar, tray, usageJar } from './jar';

const monthlyOffers = workspaceCatalogOffers().filter(
  (offer) => offer.term === 'month'
);
function monthlyUsd(tier: (typeof monthlyOffers)[number]['tier']) {
  const offer = monthlyOffers.find((item) => item.tier === tier);
  if (!offer) throw new Error(`Missing monthly workspace offer for ${tier}`);
  return offer.unitAmount / 100;
}

type Offer = {
  name: string;
  monthly: number;
  tone: string;
  description: keyof Copy;
};

const offers: Record<VersionedPlanTier, Offer> = {
  FREE: { name: 'Free', monthly: 0, tone: 'green', description: 'freeCopy' },
  PLUS: {
    name: 'Plus',
    monthly: monthlyUsd('plus'),
    tone: 'blue',
    description: 'plusCopy',
  },
  PRO: {
    name: 'Pro',
    monthly: monthlyUsd('pro'),
    tone: 'pink',
    description: 'proCopy',
  },
  MAX: {
    name: 'Max',
    monthly: monthlyUsd('max'),
    tone: 'orange',
    description: 'maxCopy',
  },
  ULTRA: {
    name: 'Ultra',
    monthly: monthlyUsd('ultra'),
    tone: 'purple',
    description: 'ultraCopy',
  },
};
const tiers = Object.keys(offers) as VersionedPlanTier[];

/** What the plans on sale cost until the new prices start. */
const todayUsd: Partial<Record<VersionedPlanTier, number>> = {
  PLUS: CURRENT_MONTHLY_SEAT_PRICES.plus / 100,
  PRO: CURRENT_MONTHLY_SEAT_PRICES.pro / 100,
};

/**
 * The announced starting price of Business in US dollars. Business has no
 * catalog offer, so its card leads to a conversation and never to checkout.
 */
const BUSINESS_FROM_USD = 25;

/**
 * Members a Free workspace can have, as published on its card. `null` leaves
 * the line out.
 */
const FREE_MEMBERS: number | null = null;

// Business tools that exist today. The plan's own contents are not published.
const businessApps = [
  'finance',
  'contacts',
  'inventory',
  'storefront',
  'forms',
  'cms',
] as const;

function offerState(t: Copy, tier: VersionedPlanTier, preview: boolean) {
  if (tier === 'FREE') return { availability: t.freeReady, action: t.start };
  const { name } = offers[tier];
  if (!preview) {
    return {
      availability: t.available,
      action: t.choosePlan.replace('{plan}', name),
    };
  }
  if (tier === 'PLUS' || tier === 'PRO') {
    return {
      availability: t.legacyOffer,
      action: t.currentPrice.replace('{plan}', name),
    };
  }
  return { availability: t.notAvailable, action: t.livePlans };
}

export const signup = '/login?returnUrl=%2Fonboarding';
const billing = `/login?returnUrl=${encodeURIComponent(getPayBillingUrl('personal'))}`;

function plan(
  t: Copy,
  tier: VersionedPlanTier,
  preview: boolean,
  format: (amount: number) => string
) {
  const { name, monthly, tone, description } = offers[tier];
  const { action, availability } = offerState(t, tier, preview);
  const featured = tier === 'PRO';
  const q = PLAN_QUOTAS[tier];
  // The versioned allowances are prospective until catalog activation.
  const currentFree = preview && tier === 'FREE';
  const today = preview ? todayUsd[tier] : undefined;
  // Nobody has the new price and allowances yet, so they say so at the top.
  const tag = preview ? tier !== 'FREE' && t.upcoming : featured && t.planFocus;
  return `<article class="plan${featured ? ' featured' : ''}" style="--bg:var(--${tone})">
    <div class="plan-name"><h3>${name}</h3>${tag ? `<span>${tag}</span>` : ''}</div>
    <p class="amt"><strong>$${format(monthly)}</strong><small>${monthly ? t.perPerson : t.perMonth}</small>${today ? `<small class="today">${t.todayPrice.replace('{price}', () => `$${format(today)}`)}</small>` : ''}</p>
    <ul><li>${check}${t[description]}</li>
      <li>${check}${currentFree ? t.freeDrive : `${format(q.driveGiB)} GiB · Drive`}</li>${tier === 'FREE' && FREE_MEMBERS ? `<li>${check}${t.freeMembers.replace('{count}', format(FREE_MEMBERS))}</li>` : ''}</ul>
    <div class="holds"><p><strong>${format(q.monthlyAiCredits.credits)}</strong> ${t.creditUnit}</p>${creditJar(q.monthlyAiCredits.credits)}</div>
    <small class="availability">${availability}</small>
    <a class="btn${featured ? ' pop' : ''}" href="${tier === 'FREE' ? signup : billing}">${action}${action.includes(name) ? '' : `<span class="sr"> · ${name}</span>`}${featured ? confetti(10) : ''}</a>
  </article>`;
}

/** Plans that start with a conversation. Nothing here can be bought. */
function business(t: Copy, format: (amount: number) => string) {
  const talk = (label: string, name: string) =>
    `<a class="btn quiet" href="/contact">${label}<span class="sr"> · ${name}</span></a>`;
  return `<article class="plan lead-plan" style="--bg:var(--teal)">
    <div class="plan-name"><h3>${t.business}</h3><span>${t.upcoming}</span></div>
    <p class="amt"><small>${t.from}</small><strong>$${format(BUSINESS_FROM_USD)}</strong><small>${t.perPerson}</small></p>
    <ul><li>${t.businessCopy}</li></ul>
    ${tray(businessApps.map((app, i) => `<i style="--i:${i}">${icon(app)}</i>`).join(''))}
    <small class="availability">${t.businessSoon}</small>
    ${talk(t.contactSales, t.business)}
  </article>
  <article class="plan" style="--bg:var(--yellow)">
    <div class="plan-name"><h3>${t.payg}</h3></div>
    <ul><li>${t.usageDetails}</li></ul>
    ${usageJar}
    <small class="availability">${t.ratesTbd}</small>
    ${talk(t.seeRates, t.payg)}
  </article>
  <article class="plan" style="--bg:var(--purple)">
    <div class="plan-name"><h3>Enterprise</h3></div>
    <ul><li>${t.customDetails}</li></ul>
    ${serverJar}
    <small class="availability">${t.custom}</small>
    ${talk(t.contactSales, 'Enterprise')}
  </article>`;
}

const audiences = ['personal', 'professional', 'business'] as const;

function switcher(t: Copy) {
  return `<fieldset class="switch"><legend class="sr">${t.plansFor}</legend>${audiences
    .map(
      (audience, i) =>
        `<label><input type="radio" name="plans" value="${audience}"${i === 0 ? ' checked' : ''}><span>${t[audience]}</span></label>`
    )
    .join('')}</fieldset>`;
}

function comparison(t: Copy, locale: Locale, preview: boolean) {
  const format = new Intl.NumberFormat(locale).format;
  const columns = [t.credits, t.storage, t.boards, t.voice, t.forms, t.runs];
  const rows = tiers.map((tier) => {
    const q = PLAN_QUOTAS[tier];
    const values = [
      q.monthlyAiCredits.credits,
      q.driveGiB,
      q.taskBoardsPerWorkspace,
      q.privateVoiceMonthlySeconds / 60,
      q.monthlyFormSubmissions,
      q.monthlyStandardAutomationRuns,
    ];
    return `<tr><th scope="row">${offers[tier].name}${preview ? `<small>${t.previewQuotas}</small>` : ''} </th>${values.map((n) => `<td>${format(n)}</td>`).join('')}</tr>`;
  });
  return `<details class="compare">
    <summary>${t.compare}</summary>
    <p class="swipe">${t.compareScroll} <svg aria-hidden="true" width="20" height="16" viewBox="0 0 20 16" fill="none" stroke="currentColor" stroke-width="2"><path d="m6 3-5 5 5 5M1 8h18m-5-5 5 5-5 5"/></svg></p>
    <div role="region" aria-label="${t.compareHead}" tabindex="0">
      <table><caption class="sr">${t.compareHead}</caption>
      <thead><tr><th scope="col">${t.plan}</th>${columns.map((title) => `<th scope="col">${title}</th>`).join('')}</tr></thead>
      <tbody>${rows.join('')}
      <tr><th scope="row">${t.business}</th><td colspan="6">${t.businessSoon}</td></tr>
      <tr><th scope="row">${t.payg}</th><td colspan="6">${t.metered} · ${t.ratesTbd}</td></tr>
      <tr><th scope="row">Enterprise</th><td colspan="6">${t.custom}</td></tr></tbody></table>
    </div>
    <p>${t.limits}</p>
  </details>`;
}

// The public catalog can go on sale after the server bindings are enabled.
// Pass its version only after the live offers have been verified.
export function pricing(
  t: Copy,
  locale: Locale,
  publishedVersion: string | null = null
) {
  const preview = publishedVersion !== WORKSPACE_CATALOG_VERSION;
  const format = new Intl.NumberFormat(locale).format;
  const cards = (group: VersionedPlanTier[]) =>
    group.map((tier) => plan(t, tier, preview, format)).join('');
  const scale = preview ? `<p class="scale">${t.previewPerSeat}</p>` : '';
  return `<section id="pricing" tabindex="-1" class="price" data-scene><div class="wrap">
    <div class="overline">${preview ? t.pricingPreview : t.pricingLive}</div>
    <div class="head"><h2>${t.pricingTitle}</h2>${switcher(t)}</div>${preview ? '' : `<p>${t.liveTerms}</p>`}
    <div class="deck">
      <div class="plans personal">${cards(['FREE', 'PLUS', 'PRO'])}${scale}</div>
      <div class="plans professional">${cards(['MAX', 'ULTRA'])}${scale}</div>
      <div class="plans business">${business(t, format)}</div>
    </div>${comparison(t, locale, preview)}
  </div></section>`;
}
