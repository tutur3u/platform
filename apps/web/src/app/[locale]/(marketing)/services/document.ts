import {
  featuredProjectMedia,
  hubCopy,
  type Product,
  productAccent,
  productLabel,
  products,
  projectsFor,
} from './catalog';
import {
  type LadderStep,
  SERVICES_COPY,
  type ServicesCopy,
  type ServicesLocale,
} from './copy';
import { NUNITO_LATIN, NUNITO_VIETNAMESE, styles } from './styles';

// Static documents with native FAQ controls and locale-specific links.
// Keep Web and Marketing identical. Neither route belongs in the sitemap.
type Page = '/services' | '/outsourcing';

const SITE = 'https://tuturuuu.com';

const escapes: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};
const esc = (text: string) => text.replace(/[&<>"']/g, (c) => escapes[c]!);

const path = (locale: ServicesLocale, route: string) =>
  locale === 'vi' ? `/vi${route === '/' ? '' : route}` : route;

/**
 * In-page links name their locale even for English (`/en/...`): a remembered
 * Vietnamese preference would otherwise send an unprefixed link back to
 * Vietnamese. next-intl redirects `/en/...` to the unprefixed URL and
 * records English as the preference.
 */
const link = (locale: ServicesLocale, route: string) =>
  `/${locale}${route === '/' ? '' : route}`;

const svg = (body: string, extra = '') =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"${extra}>${body}</svg>`;

const icon = {
  arrow: svg('<path d="M5 12h14M13 6l6 6-6 6"/>', ' stroke-width="2.4"'),
  chev: svg('<path d="m6 9 6 6 6-6"/>', ' stroke-width="2.4"'),
  check: svg('<path d="m5 12 5 5 9-10"/>', ' stroke-width="3"'),
  spark: svg(
    '<path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z"/><path d="M19 15l.9 2.1L22 18l-2.1.9L19 21l-.9-2.1L16 18l2.1-.9z"/>',
    ' stroke-width="2"'
  ),
  rocket: svg(
    '<path d="M5 15c-1.5 1.3-2 5-2 5s3.7-.5 5-2c.7-.8.7-2.1-.1-2.9a2.2 2.2 0 0 0-2.9-.1Z"/><path d="m12 15-3-3a22 22 0 0 1 2-3.9A12.9 12.9 0 0 1 22 2c0 2.7-.8 7.5-6 11a22.4 22.4 0 0 1-4 2Z"/>',
    ' stroke-width="2"'
  ),
  lock: svg(
    '<rect x="5" y="11" width="14" height="10" rx="3"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>'
  ),
  doc: svg(
    '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5M9 13h6M9 17h4"/>'
  ),
  code: svg('<path d="m8 7-5 5 5 5M16 7l5 5-5 5"/>'),
  clock: svg('<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>'),
  chat: svg(
    '<path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12Z"/>'
  ),
  coin: svg(
    '<circle cx="12" cy="12" r="9"/><path d="M12 7v10M9 9.5c0-1 1.3-1.8 3-1.8s3 .8 3 1.8-1.3 1.6-3 2-3 1-3 2 1.3 1.8 3 1.8 3-.8 3-1.8"/>'
  ),
  cursor:
    '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M4 3l16 7-7 2-2 7z"/></svg>',
};

const productIcons: Record<Product, string> = {
  tasks: svg('<circle cx="12" cy="12" r="10"/><path d="m16 9-5.5 5.5L8 12"/>'),
  calendar: svg(
    '<path d="M8 2v3M16 2v3M3 9h18"/><rect x="3" y="3" width="18" height="18" rx="2"/>'
  ),
  chat: svg(
    '<path d="M22 17a2 2 0 0 1-2 2H6.828a2 2 0 0 0-1.414.586l-2.202 2.202A.71.71 0 0 1 2 21.286V5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2z"/>'
  ),
  meet: svg(
    '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M16 3.128a4 4 0 0 1 0 7.744M22 21v-2a4 4 0 0 0-3-3.87"/><circle cx="9" cy="7" r="4"/>'
  ),
  documents: svg(
    '<path d="M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2zM14 2v5a1 1 0 0 0 1 1h5M10 9H8M16 13H8M16 17H8"/>'
  ),
  drive: svg(
    '<path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/>'
  ),
  mail: svg(
    '<path d="m22 7-8.991 5.727a2 2 0 0 1-2.009 0L2 7"/><rect x="2" y="4" width="20" height="16" rx="2"/>'
  ),
  forms: svg(
    '<rect width="8" height="4" x="8" y="2" rx="1" ry="1"/><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2M12 11h4M12 16h4M8 11h.01M8 16h.01"/>'
  ),
  finance: svg(
    '<path d="M19 7V4a1 1 0 0 0-1-1H5a2 2 0 0 0 0 4h15a1 1 0 0 1 1 1v4h-3a2 2 0 0 0 0 4h3a1 1 0 0 0 1-1v-2a1 1 0 0 0-1-1M3 5v14a2 2 0 0 0 2 2h15a1 1 0 0 0 1-1v-4"/>'
  ),
  crm: svg(
    '<path d="M10 12h4M10 8h4M14 21v-3a2 2 0 0 0-4 0v3M6 10H4a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-2M6 21V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v16"/>'
  ),
  inventory: svg(
    '<path d="M11 21.73a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73zM12 22V12M7.5 4.27l9 5.15"/><polyline points="3.29 7 12 12 20.71 7"/>'
  ),
  ai: svg(
    '<path d="M12 8V4H8M2 14h2M20 14h2M15 13v2M9 13v2"/><rect width="16" height="12" x="4" y="8" rx="2"/>'
  ),
  lms: svg(
    '<path d="M21.42 10.922a1 1 0 0 0-.019-1.838L12.83 5.18a2 2 0 0 0-1.66 0L2.6 9.08a1 1 0 0 0 0 1.832l8.57 3.908a2 2 0 0 0 1.66 0zM22 10v6M6 12.5V16a6 3 0 0 0 12 0v-3.5"/>'
  ),
  qr: svg(
    '<rect width="5" height="5" x="3" y="3" rx="1"/><rect width="5" height="5" x="16" y="3" rx="1"/><rect width="5" height="5" x="3" y="16" rx="1"/><path d="M21 16h-3a2 2 0 0 0-2 2v3M21 21v.01M12 7v3a2 2 0 0 1-2 2H7M3 12h.01M12 3h.01M12 16v.01M16 12h1M21 12v.01M12 21v-1"/>'
  ),
  storefront: svg(
    '<path d="M15 21v-5a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v5M17.774 10.31a1.12 1.12 0 0 0-1.549 0 2.5 2.5 0 0 1-3.451 0 1.12 1.12 0 0 0-1.548 0 2.5 2.5 0 0 1-3.452 0 1.12 1.12 0 0 0-1.549 0 2.5 2.5 0 0 1-3.77-3.248l2.889-4.184A2 2 0 0 1 7 2h10a2 2 0 0 1 1.653.873l2.895 4.192a2.5 2.5 0 0 1-3.774 3.244M4 10.95V19a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8.05"/>'
  ),
  workflows: svg(
    '<path d="M15.914 4a1.5 1.5 0 0 0-2.474-1.561l-9 9A1.5 1.5 0 0 0 5.5 14h4.002a.5.5 0 0 1 .471.666L8.086 20a1.5 1.5 0 0 0 2.475 1.56l9-9A1.5 1.5 0 0 0 18.5 10h-3.997a.5.5 0 0 1-.472-.667z"/>'
  ),
};

const logo =
  '<svg viewBox="0 0 512 512" aria-hidden="true"><rect width="512" height="512" fill="#fff"/><path fill="#E94646" d="M416 112a16 16 0 0 0-32 0v256a16 16 0 0 1-16 16H176a16 16 0 0 0 0 32h224a16 16 0 0 0 16-16V112Z"/><path fill="#FB7B05" d="M352 176a16 16 0 0 0-32 0v128a16 16 0 0 1-16 16H176a16 16 0 0 0 0 32h160a16 16 0 0 0 16-16V176Z"/><path fill="#4ACA3F" d="M288 176a16 16 0 0 0-32 0v64a16 16 0 0 1-16 16h-64a16 16 0 0 0 0 32h96a16 16 0 0 0 16-16v-96Z"/><path fill="#4180E9" d="M112 96a16 16 0 0 0 0 32h224a16 16 0 0 0 0-32H112Zm16 80a16 16 0 0 0-32 0v224a16 16 0 0 0 32 0V176Z"/></svg>';

/** A Sorbet hue: `--c` is the pastel fill, `--ci` its matching ink. */
const hue = (name: string) => `--c:var(--${name});--ci:var(--${name}-ink)`;

interface Context {
  t: ServicesCopy;
  contact: string;
}

const cta = ({ t, contact }: Context, kind: 'btn' | 'link' = 'btn') =>
  `<a class="${kind}" href="${contact}">${esc(t.primaryCta)}${icon.arrow}</a>`;

function navigation(
  { t, contact }: Context,
  locale: ServicesLocale,
  page: Page
) {
  const languages = (['en', 'vi'] as const)
    .map(
      (code) =>
        `<a href="${path(code, page)}" hreflang="${code}" lang="${code}"${code === locale ? ' aria-current="page"' : ''}>${code.toUpperCase()}</a>`
    )
    .join('');
  return `<div class="top"><nav class="bar" aria-label="Tuturuuu">
 <a class="brand" href="${link(locale, '/')}" aria-label="${esc(t.nav.home)}">${logo}<span>Tuturuuu</span></a>
 <span class="sp"></span>
 <div class="seg" role="group" aria-label="${esc(t.nav.language)}">${languages}</div>
 <a class="btn" href="${contact}">${esc(t.primaryCta)}</a>
</nav></div>`;
}

function hero(context: Context, locale: ServicesLocale) {
  const { hero: h } = context.t;
  const lines: [number, string?][] = [
    [70, 'pink'],
    [46],
    [58, 'blue'],
    [34],
    [80, 'purple'],
    [52],
    [40, 'green'],
    [64],
  ];
  const code = lines
    .map(
      ([width, color], i) =>
        `<i class="ln${i % 3 === 1 ? ' i1' : i % 3 === 2 ? ' i2' : ''}" style="width:${width}%;--i:${i}${color ? `;--c:var(--${color})` : ''}"></i>`
    )
    .join('');
  const phone = ['blue', 'pink', 'yellow', 'green']
    .map((color, i) => `<i style="background:var(--${color});--i:${i}"></i>`)
    .join('');
  return `<section class="hero" aria-labelledby="hero-heading"><div class="wrap">
 <a class="eyebrow" href="${path(locale, '/services')}">← ${esc(hubCopy[locale].back)}</a>
 <h1 id="hero-heading">${esc(h.title)}</h1>
 <div class="words"><p>${esc(h.sub)}</p><div class="act">${cta(context)}</div></div>
 <ul class="trust"><li>${esc(h.eyebrow)}</li>${h.trust.map((item) => `<li>${esc(item)}</li>`).join('')}</ul>
 <div class="stage" aria-hidden="true">
  <div class="u" style="${hue('pink')}"><div class="scr"><div class="cv"></div><i class="blk b1"></i><i class="blk b2"></i><i class="blk b3"></i><i class="blk b4"></i><span class="cur">${icon.cursor}</span></div><b>${esc(h.stage[0])}</b></div>
  <div class="u" style="${hue('blue')}"><div class="scr code">${code}</div><b>${esc(h.stage[1])}</b></div>
  <div class="u" style="${hue('green')}"><div class="scr"><span class="live"><i></i>${esc(h.live)}</span><svg class="chart" viewBox="0 0 200 120" preserveAspectRatio="none"><path class="area" d="M4 112 C40 104 60 92 86 80 S140 40 196 10 L196 120 L4 120Z"/><path d="M4 112 C40 104 60 92 86 80 S140 40 196 10"/></svg><div class="ph-mock">${phone}</div></div><b>${esc(h.stage[2])}</b></div>
 </div>
</div></section>`;
}

function offers(context: Context) {
  const { offers: o } = context.t;
  const mvp = `<div class="mk" style="background:transparent;box-shadow:none"><div class="phn"><div class="hd"></div>${['pink', 'yellow', 'green'].map((color) => `<div class="row" style="--c:var(--${color})"><i></i><s></s></div>`).join('')}<div class="go"></div></div></div>`;
  const outputs = o.ai
    .map(
      (label, i) =>
        `<span style="${hue(['blue', 'pink', 'yellow', 'teal'][i]!)}">${esc(label)}</span>`
    )
    .join('');
  const ai = `<div class="mk"><div class="flow"><div class="doc"><s></s><s></s><s style="width:70%"></s><s></s><s style="width:50%"></s></div><i class="wire"></i><div class="spk">${icon.spark}</div><div class="outs" style="margin-left:6px">${outputs}</div></div></div>`;
  const art = [mvp, ai];
  const cards = o.cards
    .map(
      ([title, body, price], i) =>
        `<article class="of" style="${hue(['blue', 'green'][i]!)}"><div class="tx"><h3>${esc(title)}</h3><p>${esc(body)}</p><span class="pr">${esc(price)}</span></div><div class="art" aria-hidden="true">${art[i] ?? ''}</div></article>`
    )
    .join('');
  return `<section class="sec" id="offers" aria-labelledby="offers-heading"><div class="wrap">
 <div class="head"><h2 id="offers-heading">${esc(o.title)}</h2></div>
 <div class="offers">${cards}</div>
 <div class="more">${cta(context, 'link')}</div>
</div></section>`;
}

function why(context: Context) {
  const { why: w } = context.t;
  const icons = [icon.code, icon.clock, icon.coin, icon.chat];
  const points = w.points
    .map(
      ([title, body], i) =>
        `<div class="pt" style="${hue(['purple', 'blue', 'yellow', 'green'][i]!)}"><span class="k">${icons[i]}</span><div><h3>${esc(title)}</h3><p>${esc(body)}</p></div></div>`
    )
    .join('');
  const tracks = [
    'left:30%;width:40%;--c:var(--pink)',
    'left:26%;width:40%;--c:var(--blue)',
    'left:58%;width:40%;--c:var(--green)',
  ];
  const zones = w.timeZones
    ? `<div class="card"><h4>${esc(w.timeZones.title)}</h4><div class="tz">${w.timeZones.rows
        .map(
          (row, i) =>
            `<div class="tzr"><span>${esc(row)}</span><div class="trk"><i style="${tracks[i]}"></i>${i === 2 ? '<span class="ov" style="left:56%;width:16%"></span>' : ''}</div></div>`
        )
        .join('')}</div><p class="tzn">${esc(w.timeZones.note)}</p></div>`
    : '';
  const cells = Array.from(
    { length: 10 },
    (_, i) => `<i${i === 4 ? ' class="r"' : i === 9 ? ' class="r d"' : ''}></i>`
  ).join('');
  const cadence = `<div class="card"><h4>${esc(w.cadence.title)}</h4><div class="cad" aria-hidden="true">${cells}</div><div class="cadl"><span>${esc(w.cadence.weeks[0])}</span><span>${esc(w.cadence.weeks[1])}</span></div><div class="key"><span style="--c:var(--blue)"><i></i>${esc(w.cadence.key[0])}</span><span style="--c:var(--green)"><i></i>${esc(w.cadence.key[1])}</span></div></div>`;
  return `<section class="band why" aria-labelledby="why-heading"><div class="wrap">
 <div class="head"><h2 id="why-heading">${esc(w.title)}</h2></div>
 <div class="grid"><div class="pts">${points}</div><div class="viz">${zones}${cadence}</div></div>
 <div class="more">${cta(context)}</div>
</div></section>`;
}

function step(context: Context, s: LadderStep, i: number) {
  const href = s.href === 'contact' ? context.contact : s.href;
  const detail =
    'price' in s
      ? `<p class="big">${esc(s.price)}</p><p class="time">${esc(s.time)}</p><ul class="ticks">${s.items.map((item) => `<li>${icon.check}<span>${esc(item)}</span></li>`).join('')}</ul>`
      : `<ul class="rows">${s.rows.map(([item, price]) => `<li><span>${esc(item)}</span><b>${esc(price)}</b></li>`).join('')}</ul>`;
  return `<article class="md lad${s.highlight ? ' hi' : ''}" style="${hue(['yellow', 'pink', 'green'][i]!)}">
  <span class="kick">${esc(s.kicker)}</span><h3>${esc(s.title)}</h3><p class="lsub">${esc(s.sub)}</p>${detail}
  <p class="lfoot">${esc(s.foot)}</p><a class="btn quiet" href="${href}">${esc(s.cta)}</a></article>`;
}

function ladder(context: Context) {
  const { ladder: l } = context.t;
  const trustIcons = [icon.lock, icon.code, icon.doc];
  return `<section class="band ladder" id="pricing" aria-labelledby="pricing-heading"><div class="wrap">
 <span class="eyebrow">${esc(l.eyebrow)}</span>
 <div class="head" style="margin-top:16px"><h2 id="pricing-heading">${esc(l.title)}</h2><p>${esc(l.sub)}</p></div>
 <div class="mods">${l.steps.map((s, i) => step(context, s, i)).join('')}</div>
 <ul class="ltrust">${l.trust.map((item, i) => `<li>${trustIcons[i]}<span>${esc(item)}</span></li>`).join('')}</ul>
</div></section>`;
}

function packages(context: Context) {
  const { packages: p } = context.t;
  const tiers = p.tiers
    .map(
      (tier) =>
        `<article class="tier${tier.popular ? ' hi' : ''}">${tier.popular ? `<span class="badge">${esc(p.labels.popular)}</span>` : ''}<h3>${esc(tier.name)}</h3><p class="big">${esc(tier.price)}</p><p class="tdesc">${esc(tier.scope)}</p>
  <dl><div><dt>${esc(p.labels.delivery)}</dt><dd>${esc(tier.delivery)}</dd></div><div><dt>${esc(p.labels.revisions)}</dt><dd>${esc(tier.revisions)}</dd></div></dl><a class="btn quiet" href="${context.contact}">${esc(tier.cta)}</a></article>`
    )
    .join('');
  return `<section class="sec" id="packages" aria-labelledby="packages-heading"><div class="wrap">
 <div class="head"><h2 id="packages-heading">${esc(p.title)}</h2><p>${esc(p.sub)}</p></div>
 <h3 class="pname">${esc(p.name)}</h3>
 <p class="pdesc">${esc(p.description)}</p>
 <div class="tiers">${tiers}</div>
 <p class="pfoot">${esc(p.foot)}</p>
</div></section>`;
}

function process(context: Context) {
  const { process: p } = context.t;
  const art = [
    '<div class="call"><div><i style="background:var(--blue)"></i></div><div><i style="background:var(--pink)"></i></div></div>',
    '<div class="pdoc"><s></s><s></s><s style="width:80%"></s><s></s><s style="width:50%"></s></div>',
    '<div class="spr"><div><i></i><i></i><i></i></div></div>',
    `<div class="lch"><div class="box"><s></s><s style="width:70%"></s><s></s></div><span class="rk">${icon.rocket}</span><div class="box"><s></s><s></s><s style="width:50%"></s></div></div>`,
  ];
  const tones = ['blue', 'yellow', 'purple', 'green'];
  const steps = p.steps
    .map(
      ([title, body], i) =>
        `<li class="st" style="${hue(tones[i]!)}"><span class="n">${i + 1}</span><h3>${esc(title)}</h3><p>${esc(body)}</p><div class="sv" aria-hidden="true"><span class="tag">${esc(p.tags[i] ?? '')}</span>${art[i]}</div></li>`
    )
    .join('');
  return `<section class="sec" id="process" aria-labelledby="process-heading"><div class="wrap">
 <div class="head"><h2 id="process-heading">${esc(p.title)}</h2></div>
 <div class="steps"><div class="track" aria-hidden="true"><i></i></div><ol>${steps}</ol></div>
 <div class="more">${cta(context, 'link')}</div>
</div></section>`;
}

function faq(context: Context) {
  const { faq: f } = context.t;
  const items = f.items
    .map(
      ([question, answer], i) =>
        `<details${i === 0 ? ' open' : ''}><summary>${esc(question)}${icon.chev}</summary><p>${esc(answer)}</p></details>`
    )
    .join('');
  return `<section class="sec faq" id="faq" aria-labelledby="faq-heading" style="padding-top:0"><div class="wrap grid">
 <div><h2 id="faq-heading">${esc(f.title)}</h2><div class="more">${cta(context)}</div></div>
 <div class="qa">${items}</div>
</div></section>`;
}

function end(context: Context, c = context.t.contact) {
  return `<section class="end" id="contact" aria-labelledby="contact-heading"><div class="wrap grid">
 <h2 id="contact-heading">${esc(c.title)}</h2><p class="lead">${esc(c.body)}</p>
 <div class="act">${cta(context)}</div>
</div></section>`;
}

function recentWork(locale: ServicesLocale, preview = false) {
  const copy = hubCopy[locale];
  const projects = projectsFor(locale);
  if (preview) {
    const cards = projects
      .slice(0, 6)
      .map(([key, name, url]) => {
        const media = featuredProjectMedia[key]!;
        const logoClass = media.wideLogo ? 'pcard-logo wide' : 'pcard-logo';
        return `<a class="pcard" href="${esc(url)}" rel="noopener"><div class="pcard-media"><img src="${media.cover}" alt="" width="960" height="600" loading="lazy" decoding="async"></div><div class="pcard-body"><div class="pcard-brand"><img class="${logoClass}" src="${media.logo}" alt="" width="28" height="28" loading="lazy" decoding="async"><span class="pcard-name">${esc(name)}</span></div><h3 class="pcard-title">${esc(copy.projects[key])}</h3></div></a>`;
      })
      .join('');
    return `<section class="sec work-sec" id="work" aria-labelledby="work-heading"><div class="wrap">
 <h2 id="work-heading">${esc(copy.work)}</h2>
 <div class="work-grid">${cards}</div>
 <div class="more"><a class="link" href="${link(locale, '/outsourcing')}">${esc(copy.cta)}${icon.arrow}</a></div>
</div></section>`;
  }
  const cards = projects
    .map(
      ([key, name, url]) =>
        `<a class="tier" href="${esc(url)}" rel="noopener"><h3>${esc(name)}</h3><p class="tdesc">${esc(copy.projects[key])}</p></a>`
    )
    .join('');
  return `<section class="band why" id="work" aria-labelledby="work-heading"><div class="wrap">
  <h2 id="work-heading">${esc(copy.work)}</h2><div class="tiers">${cards}</div>
</div></section>`;
}

function hub(context: Context, locale: ServicesLocale) {
  const copy = hubCopy[locale];
  const { offers: o, packages: pkg } = context.t;
  const cards = [
    [o.cards[0]![0], copy.mvp, 'blue'],
    [o.cards[1]![0], copy.ai, 'green'],
    [pkg.name, copy.landing, 'pink'],
  ] as const;
  const apps = products
    .map(
      (slug) =>
        `<a class="app-chip" href="${link(locale, `/products/${slug}`)}"><span class="app-ico" style="${hue(productAccent[slug])}">${productIcons[slug]}</span><span>${esc(productLabel(slug))}</span></a>`
    )
    .join('');
  return `<section class="hero hero-hub" aria-labelledby="hero-heading"><div class="wrap">
 <h1 id="hero-heading">${esc(copy.headline)}</h1>
 <div class="words"><p>${esc(copy.sub)}</p><div class="act"><a class="btn" href="${link(locale, '/outsourcing')}">${esc(copy.cta)}${icon.arrow}</a></div></div>
</div></section>
<section class="sec" id="offers" aria-labelledby="offers-heading"><div class="wrap">
 <h2 id="offers-heading">${esc(copy.offers)}</h2>
 <div class="mods">${cards
   .map(
     ([title, body, color]) =>
       `<article class="of" style="${hue(color)}"><div class="tx"><h3>${esc(title)}</h3><p>${esc(body)}</p></div></article>`
   )
   .join('')}</div>
</div></section>
${recentWork(locale, true)}
<section class="band ladder" id="suite" aria-labelledby="suite-heading"><div class="wrap">
 <div class="head suite-head"><h2 id="suite-heading">${esc(copy.suite)}</h2><p>${esc(copy.suiteBody)}</p></div>
 <div class="app-chips">${apps}</div>
 <div class="more"><a class="btn" href="${link(locale, '/pricing')}">${esc(copy.pricing)}${icon.arrow}</a></div>
</div></section>
${end(context, { title: copy.contact, body: copy.contactBody })}`;
}

function outsourcing(context: Context, locale: ServicesLocale) {
  return `${hero(context, locale)}
${offers(context)}
${why(context)}
${ladder(context)}
${packages(context)}
${recentWork(locale)}
${process(context)}
${faq(context)}
${end(context)}`;
}

/** Only /services is listed in search; /outsourcing stays unlisted. */
const isIndexable = (page: Page) => page === '/services';

function render(locale: ServicesLocale, page: Page) {
  const t = SERVICES_COPY[locale];
  const copy = hubCopy[locale];
  const context: Context = { t, contact: link(locale, '/contact') };
  const url = (code: ServicesLocale) => `${SITE}${path(code, page)}`;
  const seo =
    page === '/services'
      ? {
          title: copy.title,
          description: copy.ogDescription,
          ogTitle: copy.ogTitle,
        }
      : {
          title: t.seo.title,
          description: t.seo.description,
          ogTitle: t.seo.title,
        };
  const ogImage = `${SITE}/media/services/og-outsource-${locale}.png`;
  const ogLocale = locale === 'vi' ? 'vi_VN' : 'en_US';
  const ogAltLocale = locale === 'vi' ? 'en_US' : 'vi_VN';
  return `<!doctype html>
<html lang="${locale}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<link rel="preload" href="${NUNITO_LATIN}" as="font" type="font/woff2" crossorigin>${locale === 'vi' ? `\n<link rel="preload" href="${NUNITO_VIETNAMESE}" as="font" type="font/woff2" crossorigin>` : ''}
<title>${esc(seo.title)}</title>
<meta name="description" content="${esc(seo.description)}">
<meta name="robots" content="${isIndexable(page) ? 'index, follow' : 'noindex, nofollow'}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="Tuturuuu">
<meta property="og:title" content="${esc(seo.ogTitle)}">
<meta property="og:description" content="${esc(seo.description)}">
<meta property="og:url" content="${url(locale)}">
<meta property="og:locale" content="${ogLocale}">
<meta property="og:locale:alternate" content="${ogAltLocale}">
<meta property="og:image" content="${ogImage}">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="${esc(seo.ogTitle)}">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${esc(seo.ogTitle)}">
<meta name="twitter:description" content="${esc(seo.description)}">
<meta name="twitter:image" content="${ogImage}">
<link rel="icon" type="image/png" sizes="32x32" href="/favicon-32x32.png">
<meta name="color-scheme" content="light dark">
<link rel="canonical" href="${url(locale)}">
<link rel="alternate" hreflang="en" href="${url('en')}">
<link rel="alternate" hreflang="vi" href="${url('vi')}">
<link rel="alternate" hreflang="x-default" href="${url('en')}">
<style>${styles}</style>
</head>
<body>
<a class="skip" href="#main">${esc(copy.skipToMain)}</a>
${navigation(context, locale, page)}
<main id="main">
${page === '/services' ? hub(context, locale) : outsourcing(context, locale)}
</main>
<footer><div class="wrap"><span>${esc(t.footer)}</span><a href="${context.contact}">${esc(t.nav.contact)}</a></div></footer>
</body>
</html>`;
}

const documents = {
  '/services': { en: render('en', '/services'), vi: render('vi', '/services') },
  '/outsourcing': {
    en: render('en', '/outsourcing'),
    vi: render('vi', '/outsourcing'),
  },
};

export function serveDocument(page: Page, locale: string) {
  if (locale !== 'en' && locale !== 'vi')
    return new Response(null, { status: 404 });

  return new Response(documents[page][locale], {
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Language': locale,
      'Cache-Control': 'private, max-age=0',
      // No header when indexable: hosts and previews add their own noindex.
      ...(isIndexable(page) ? {} : { 'X-Robots-Tag': 'noindex, nofollow' }),
    },
  });
}
