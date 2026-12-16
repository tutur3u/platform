import { activeWorkspaceCatalog } from '@tuturuuu/payment-core/public-prices';
import {
  PLAN_QUOTAS,
  type VersionedPlanTier,
} from '@tuturuuu/utils/plan-quota-policy';
import { getPayBillingUrl } from '@/lib/pay-app-url';
import { check, confetti } from './confetti';
import type { Copy, Locale } from './copy';

// Monthly USD per seat in workspace-catalog.ts. Public checkout availability
// is independent of the preview. Only mark an offer live after catalog readback.
type Offer = {
  name: string;
  monthly: number;
  tone: string;
  description: keyof Copy;
};

const offers: Record<VersionedPlanTier, Offer> = {
  FREE: { name: 'Free', monthly: 0, tone: 'green', description: 'freeCopy' },
  PLUS: { name: 'Plus', monthly: 10, tone: 'blue', description: 'plusCopy' },
  PRO: { name: 'Pro', monthly: 20, tone: 'pink', description: 'proCopy' },
  MAX: { name: 'Max', monthly: 100, tone: 'orange', description: 'maxCopy' },
  ULTRA: {
    name: 'Ultra',
    monthly: 200,
    tone: 'purple',
    description: 'ultraCopy',
  },
};
const tiers = Object.keys(offers) as VersionedPlanTier[];
// Read the same server-side bindings as the public pricing route. No request
// to the catalog, and a partial configuration cannot break an anonymous page.
function catalogSnapshot() {
  try {
    return activeWorkspaceCatalog();
  } catch {
    return null;
  }
}
const catalog = catalogSnapshot();
const preview = catalog === null;

function offerState(t: Copy, tier: VersionedPlanTier) {
  if (tier === 'FREE') return { availability: t.noCard, action: t.start };
  const product = catalog?.find(
    (offer) => offer.tier === tier.toLowerCase() && offer.term === 'month'
  );
  const { name, monthly } = offers[tier];
  if (product?.unitAmount === monthly * 100) {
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

// Sample sizes for the estimate are independent of checkout quantities.
const teamSizes = [1, 3, 5, 10];

function estimator(t: Copy) {
  return `<fieldset class="estimate">
    <legend>${t.teamSize}</legend>
    <div>${teamSizes
      .map(
        (size) => `<label>
      <input type="radio" name="seats" value="${size}"${size === 1 ? ' checked' : ''}>
      <span>${size === 1 ? t.oneSeat : t.seats.replace('{size}', String(size))}</span>
    </label>`
      )
      .join('')}</div>
    <small>${t.planEstimate}</small>
  </fieldset>`;
}

export const signup = '/login?returnUrl=%2Fonboarding';
const billing = `/login?returnUrl=${encodeURIComponent(getPayBillingUrl('personal'))}`;

function plan(
  t: Copy,
  tier: VersionedPlanTier,
  format: (amount: number) => string
) {
  const { name, monthly, tone, description } = offers[tier];
  const { action, availability } = offerState(t, tier);
  const featured = tier === 'PRO';
  const q = PLAN_QUOTAS[tier];
  // The versioned allowances are prospective until catalog activation.
  const currentFree = preview && tier === 'FREE';
  return `<article class="plan${featured ? ' featured' : ''}" style="--bg:var(--${tone})">
    <div class="plan-name"><h3>${name}</h3>${featured ? `<span>${t.planFocus}</span>` : ''}</div>
    <div class="amt" aria-live="polite" aria-atomic="true">${teamSizes.map((size) => `<strong data-size="${size}">$${format(monthly * size)}</strong>`).join('')}<small>${t.perMonth}</small></div>
    <ul><li>${check}${t[description]}</li>
      <li>${check}${currentFree ? t.freeDrive : `${format(q.driveGiB)} GiB · Drive`}</li>
      <li>${check}${currentFree ? t.freeStarter : `${format(q.monthlyAiCredits.credits)} ${t.creditUnit}`}</li></ul>
    <small class="availability">${availability}</small>
    <a class="btn${featured ? ' pop' : ''}" href="${tier === 'FREE' ? signup : billing}">${action}${action.includes(name) ? '' : `<span class="sr"> · ${name}</span>`}${featured ? confetti(10) : ''}</a>
  </article>`;
}

function comparison(t: Copy, locale: Locale) {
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
      <tr><th scope="row">Enterprise</th><td colspan="6">${t.custom}</td></tr>
      <tr><th scope="row">${t.payg}</th><td colspan="6">${t.metered} · ${t.ratesTbd}</td></tr></tbody></table>
    </div>
    <p>${t.limits}</p>
  </details>`;
}

export function pricing(t: Copy, locale: Locale) {
  const format = new Intl.NumberFormat(locale).format;
  return `<section id="pricing" tabindex="-1" class="price"><div class="wrap">
    <div class="overline">${preview ? t.pricingPreview : t.pricingLive}</div>
    <div class="head"><h2>${t.pricingTitle}</h2><p>${preview ? t.priceTerms : t.liveTerms}</p></div>
    ${estimator(t)}<div class="plans">${tiers.map((tier) => plan(t, tier, format)).join('')}</div>
    <div class="extra">
      <article style="--bg:var(--yellow)"><div><h3>Enterprise</h3><p>${t.customDetails}</p></div><a class="btn quiet" href="/contact">${t.contactSales}</a></article>
      <article style="--bg:var(--teal)"><div><h3>${t.payg}</h3><p>${t.usageDetails} ${t.ratesTbd}.</p></div><a class="btn quiet" href="/contact">${t.seeRates}</a></article>
    </div>${comparison(t, locale)}
  </div></section>`;
}
