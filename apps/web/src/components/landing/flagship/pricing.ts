import { activeWorkspaceCatalog } from '@tuturuuu/payment-core/public-prices';
import { check } from './confetti';
import {
  PLAN_QUOTAS,
  type VersionedPlanTier,
} from '@tuturuuu/utils/plan-quota-policy';
import { getPayBillingUrl } from '@/lib/pay-app-url';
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

function status(t: Copy, tier: VersionedPlanTier) {
  if (tier === 'FREE') return t.noCard;
  const product = catalog?.find(
    (offer) => offer.tier === tier.toLowerCase() && offer.term === 'month'
  );
  if (product?.unitAmount === offers[tier].monthly * 100) return t.available;
  return tier === 'PLUS' || tier === 'PRO' ? t.legacyOffer : t.notAvailable;
}

export const signup = '/login?returnUrl=%2Fonboarding';
const billing = `/login?returnUrl=${encodeURIComponent(getPayBillingUrl('personal'))}`;

function plan(
  t: Copy,
  tier: VersionedPlanTier,
  format: (amount: number) => string
) {
  const { name, monthly, tone, description } = offers[tier];
  const cta = tier === 'FREE' ? t.start : t.signupPaid;
  const q = PLAN_QUOTAS[tier];
  return `<article class="plan" style="--bg:var(--${tone})">
    <h3>${name}</h3><div class="amt"><strong>$${monthly}</strong><small>${t.perMonth}</small></div>
    <ul><li>${check}${t[description]}</li>
      <li>${check}${format(q.driveGiB)} GiB · Drive</li>
      <li>${check}${format(q.monthlyAiCredits.credits)} ${t.creditUnit}</li></ul>
    <small class="availability">${status(t, tier)}</small>
    <a class="btn" href="${tier === 'FREE' ? signup : billing}">${cta}<span class="sr"> · ${name}</span></a>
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
    return `<tr><th scope="row">${offers[tier].name}</th>${values.map((n) => `<td>${format(n)}</td>`).join('')}</tr>`;
  });
  return `<details class="compare" open>
    <summary>${t.compare}</summary>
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
    <div class="plans">${tiers.map((tier) => plan(t, tier, format)).join('')}</div>
    <div class="extra">
      <article style="--bg:var(--yellow)"><div><h3>Enterprise</h3><p>${t.customDetails}</p></div><a class="btn quiet" href="/contact">${t.contactSales}</a></article>
      <article style="--bg:var(--teal)"><div><h3>${t.payg}</h3><p>${t.usageDetails} ${t.ratesTbd}.</p></div><a class="btn quiet" href="/contact">${t.seeRates}</a></article>
    </div>${comparison(t, locale)}
  </div></section>`;
}
