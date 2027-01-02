import { CURRENT_MONTHLY_SEAT_PRICES } from '@tuturuuu/payment-core/public-prices';
import {
  PLAN_LIMITS,
  type PlanState,
  type PlanTier,
  planState,
  SHOWN_FREE_MEMBER_LIMIT,
} from '@tuturuuu/utils/plan-limits';
import type { VersionedPlanTier } from '@tuturuuu/utils/plan-quota-policy';
import { getPayBillingUrl } from '@/lib/pay-app-url';
import { check, confetti } from './confetti';
import type { Copy, Locale } from './copy';
import { icon } from './icons';
import { creditJar, serverJar, tray, usageJar } from './jar';

type Offer = {
  name: string;
  tone: string;
  description: keyof Copy;
};

const offers: Record<VersionedPlanTier, Offer> = {
  FREE: { name: 'Free', tone: 'green', description: 'freeCopy' },
  PLUS: { name: 'Plus', tone: 'blue', description: 'plusCopy' },
  PRO: { name: 'Pro', tone: 'pink', description: 'proCopy' },
  MAX: { name: 'Max', tone: 'orange', description: 'maxCopy' },
  ULTRA: { name: 'Ultra', tone: 'purple', description: 'ultraCopy' },
};
const tiers = Object.keys(offers) as VersionedPlanTier[];

/** What the plans on sale cost until the new prices start. */
const todayUsd: Partial<Record<VersionedPlanTier, number>> = {
  PLUS: CURRENT_MONTHLY_SEAT_PRICES.plus / 100,
  PRO: CURRENT_MONTHLY_SEAT_PRICES.pro / 100,
};

/** Which plans a page presents as announced and which as in force. */
export type StateOf = (tier: PlanTier) => PlanState;

// Business tools that exist today. The plan's own contents are not published.
const businessApps = [
  'finance',
  'contacts',
  'inventory',
  'storefront',
  'forms',
  'cms',
] as const;

export const signup = '/login?returnUrl=%2Fonboarding';
const billing = `/login?returnUrl=${encodeURIComponent(getPayBillingUrl('personal'))}`;

function plan(
  t: Copy,
  tier: VersionedPlanTier,
  state: PlanState,
  format: (amount: number) => string
) {
  const { name, tone, description } = offers[tier];
  const { monthlyUsd, aiCredits, driveGiB, meetPersonMinutes } =
    PLAN_LIMITS[tier];
  const upcoming = state === 'upcoming';
  const free = tier === 'FREE';
  const featured = tier === 'PRO';
  // Plus and Pro are on sale at today's price, so that price leads and the
  // coming one is marked. Max and Ultra are not on sale yet.
  const today = upcoming ? todayUsd[tier] : undefined;
  // One tag covers the card's credits, Drive and Meet minutes.
  const tag = upcoming
    ? free || today
      ? t.previewQuotas
      : t.upcoming
    : featured && t.planFocus;
  // An announced paid plan has nothing to buy yet.
  const action = free
    ? t.start
    : upcoming
      ? ''
      : t.choosePlan.replace('{plan}', name);
  const availability = free
    ? t.freeReady
    : upcoming
      ? today
        ? t.legacyOffer
        : t.notAvailable
      : t.available;
  const members =
    free && SHOWN_FREE_MEMBER_LIMIT
      ? `<li>${check}${t.freeMembers.replace('{count}', format(SHOWN_FREE_MEMBER_LIMIT))}</li>`
      : '';
  return `<article class="plan${featured ? ' featured' : ''}" style="--bg:var(--${tone})">
    <div class="plan-name"><h3>${name}</h3>${tag ? `<span>${tag}</span>` : ''}</div>
    <p class="amt"><strong>$${format(today ?? monthlyUsd)}</strong><small>${monthlyUsd ? t.perPerson : t.perMonth}</small>${today ? `<small class="next">${t.upcoming} $${format(monthlyUsd)}</small>` : ''}</p>
    <ul><li>${check}${t[description]}</li>
      <li>${check}${format(driveGiB)} GiB · Drive${free ? ` ${t.perWorkspace}` : ''}</li><li>${check}${format(meetPersonMinutes)} ${t.meetMinutes}</li>${members}</ul>
    <div class="holds"><p><strong>${format(aiCredits)}</strong> ${t.creditUnit}</p>${creditJar(aiCredits)}</div>
    <small class="availability">${availability}</small>
    ${action ? `<a class="btn${featured ? ' pop' : ''}" href="${free ? signup : billing}">${action}${action.includes(name) ? '' : `<span class="sr"> · ${name}</span>`}${featured ? confetti(10) : ''}</a>` : ''}
  </article>`;
}

/** Plans that start with a conversation. Nothing here can be bought. */
function business(
  t: Copy,
  state: PlanState,
  format: (amount: number) => string
) {
  const { monthlyUsd, aiCredits, driveGiB, meetPersonMinutes } =
    PLAN_LIMITS.BUSINESS;
  const talk = (label: string, name: string) =>
    `<a class="btn quiet" href="/contact">${label}<span class="sr"> · ${name}</span></a>`;
  return `<article class="plan lead-plan" style="--bg:var(--teal)">
    <div class="plan-name"><h3>${t.business}</h3>${state === 'upcoming' ? `<span>${t.upcoming}</span>` : ''}</div>
    <p class="amt"><small>${t.from}</small><strong>$${format(monthlyUsd)}</strong><small>${t.perPerson}</small></p>
    <ul><li>${check}${t.businessCopy}</li><li>${check}${format(aiCredits)} ${t.creditUnit}</li><li>${check}${format(driveGiB)} GiB · Drive</li><li>${check}${format(meetPersonMinutes)} ${t.meetMinutes}</li></ul>
    ${tray(businessApps.map((app, i) => `<i style="--i:${i}">${icon(app)}</i>`).join(''))}
    <small class="availability">${state === 'upcoming' ? t.businessSoon : t.available}</small>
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

function comparison(t: Copy, locale: Locale, stateOf: StateOf) {
  const format = new Intl.NumberFormat(locale).format;
  const columns = [t.credits, t.storage, t.meetMinutes];
  const row = (tier: PlanTier, name: string) => {
    const { aiCredits, driveGiB, meetPersonMinutes } = PLAN_LIMITS[tier];
    const mark =
      stateOf(tier) === 'upcoming' ? `<small>${t.previewQuotas}</small>` : '';
    return `<tr><th scope="row">${name}${mark} </th>${[aiCredits, driveGiB, meetPersonMinutes].map((n) => `<td>${format(n)}</td>`).join('')}</tr>`;
  };
  return `<details class="compare">
    <summary>${t.compare}</summary>
    <p class="swipe">${t.compareScroll} <svg aria-hidden="true" width="20" height="16" viewBox="0 0 20 16" fill="none" stroke="currentColor" stroke-width="2"><path d="m6 3-5 5 5 5M1 8h18m-5-5 5 5-5 5"/></svg></p>
    <div role="region" aria-label="${t.compareHead}" tabindex="0">
      <table><caption class="sr">${t.compareHead}</caption>
      <thead><tr><th scope="col">${t.plan}</th>${columns.map((title) => `<th scope="col">${title}</th>`).join('')}</tr></thead>
      <tbody>${tiers.map((tier) => row(tier, offers[tier].name)).join('')}
      ${row('BUSINESS', t.business)}
      <tr><th scope="row">${t.payg}</th><td colspan="3">${t.metered} · ${t.ratesTbd}</td></tr>
      <tr><th scope="row">Enterprise</th><td colspan="3">${t.custom}</td></tr></tbody></table>
    </div>
    <p>${t.limits}</p>
  </details>`;
}

export function pricing(t: Copy, locale: Locale, stateOf: StateOf = planState) {
  const format = new Intl.NumberFormat(locale).format;
  // All paid plans open together, so one of them speaks for the heading.
  const upcoming = stateOf('PRO') === 'upcoming';
  const cards = (group: VersionedPlanTier[]) =>
    group.map((tier) => plan(t, tier, stateOf(tier), format)).join('');
  const scale = upcoming ? `<p class="scale">${t.previewPerSeat}</p>` : '';
  return `<section id="pricing" tabindex="-1" class="price" data-scene><div class="wrap">
    <div class="overline">${upcoming ? t.pricingPreview : t.pricingLive}</div>
    <div class="head"><h2>${t.pricingTitle}</h2>${switcher(t)}</div><p class="note">${upcoming ? t.upgradesPaused : t.liveTerms}</p>
    <div class="deck">
      <div class="plans personal">${cards(['FREE', 'PLUS', 'PRO'])}${scale}</div>
      <div class="plans professional">${cards(['MAX', 'ULTRA'])}${scale}</div>
      <div class="plans business">${business(t, stateOf('BUSINESS'), format)}</div>
    </div>${comparison(t, locale, stateOf)}
  </div></section>`;
}
