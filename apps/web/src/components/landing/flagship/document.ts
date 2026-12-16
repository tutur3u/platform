import { TUTURUUU_LOCAL_LOGO_URL } from '@tuturuuu/ui/custom/tuturuuu-logo-urls';
import sorbet from '@tuturuuu/ui/sorbet-tokens.json';
import en from '../../../../messages/en.json';
import vi from '../../../../messages/vi.json';
import { latin, styles, vietnamese } from './styles';
import { valley } from './valley';

type Copy = typeof en.flagship;
type Locale = 'en' | 'vi';
const base = 'https://tuturuuu.com/home/new';

function escapeText(text: string) {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

const arrow = '<span aria-hidden="true">→</span>';
function chapters(t: Copy) {
  return [
    {
      type: 'plan',
      products: 'Meet · Tasks',
      title: t.plan,
      body: t.planCopy,
      path: '/products/meet',
      link: t.meet,
      preview: `<strong>${t.trip}</strong>
        <div class="poll"><span>${t.fri}</span><span>${t.sat} ✓</span><span>${t.sun}</span></div>
        <div><div class="task">${t.route}</div><div class="task">${t.kits}</div><div class="task">${t.bus}</div></div>`,
    },
    {
      type: 'notes',
      figureFirst: true,
      products: 'Docs · Sheets · Slides',
      title: t.collect,
      body: t.collectCopy,
      path: '/products/documents',
      link: t.docs,
      preview: `<strong>${t.samples}</strong>
        <div class="chart"><span>${t.shore}</span><span>${t.island}</span><span>${t.inlet}</span></div>
        <div>${t.observations}</div>`,
    },
    {
      type: 'lesson',
      products: 'Teach · Learn',
      title: t.teach,
      body: t.teachCopy,
      path: '/products/lms',
      link: t.learn,
      preview: `<svg viewBox="0 0 320 106" width="320" height="106">
        <rect width="320" height="106" fill="var(--blue-calm)"/>
        <circle cx="210" cy="50" r="34" fill="var(--sun)"/>
        <path d="M0 10 90 39 144 66 255 27 320 36V106H0Z" fill="var(--ridge)"/>
        <path d="M0 32 90 44 180 79 320 30V106H0Z" fill="var(--pine)"/>
        <path d="M0 75H320V106H0Z" fill="var(--water)"/>
        <path d="M128 79h76l-35 5 68 8H88l80-7Z" fill="var(--sun)"/>
      </svg>
      <strong>${t.classroom}</strong><b>${t.lesson}</b>
      ${t.report}<span class="stamp">${t.done} ✓</span>`,
    },
  ]
    .map(
      (
        { type, figureFirst, products, title, body, path, link, preview },
        index
      ) => `
    <section class="chapter ${type}${figureFirst ? ' figure-first' : ''}">
      <div>
        <div class="tag">0${index + 1} &nbsp; / &nbsp; ${products}</div>
        <h2>${title}</h2><p>${body}</p>
        <a href="${path}">${link} ${arrow}</a>
      </div>
      <figure aria-hidden="true"><div class="window">${preview}</div></figure>
    </section>`
    )
    .join('');
}

function render(locale: Locale, messages: Copy) {
  const t = Object.fromEntries(
    Object.entries(messages).map(([key, text]) => [key, escapeText(text)])
  ) as Copy;
  const other = locale === 'en' ? 'vi' : 'en';
  const brand = (loading: 'eager' | 'lazy') =>
    `<a class="brand" href="/home"><img src="${TUTURUUU_LOCAL_LOGO_URL}" width="36" height="36" alt="" loading="${loading}">Tuturuuu</a>`;
  const preload = (url: string) =>
    `<link rel="preload" href="${url}" as="font" type="font/woff2" crossorigin>`;
  return `<!doctype html>
<html lang="${locale}">
<head>
<meta charset="utf-8">
<link rel="icon" type="image/png" sizes="32x32" href="/favicon-32x32.png">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<meta name="theme-color" media="(prefers-color-scheme: light)" content="${sorbet.color.light.background}">
<meta name="theme-color" media="(prefers-color-scheme: dark)" content="${sorbet.color.dark.background}">
<title>${t.title}</title>
<meta name="description" content="${t.summary}">
<link rel="canonical" href="${base}?lang=${locale}">
<link rel="alternate" hreflang="en" href="${base}?lang=en">
<link rel="alternate" hreflang="vi" href="${base}?lang=vi">
<link rel="alternate" hreflang="x-default" href="${base}">
<meta property="og:title" content="${t.title}">
<meta property="og:description" content="${t.summary}">
<meta property="og:type" content="website">
<meta property="og:url" content="${base}?lang=${locale}">
<meta property="og:image" content="https://tuturuuu.com/media/logos/og-image.jpg">
${preload(latin)}${locale === 'vi' ? preload(vietnamese) : ''}
<style>${styles}</style>
</head>
<body>
<a class="skip" href="#main">${t.skip}</a>
<header>
    ${brand('eager')}
    <nav aria-label="${t.nav}">
      <a href="#tour">${t.products}</a>
      <a href="/pricing">${t.price}</a>
      <a href="/about">${t.about}</a>
    </nav>
    <div class="actions">
      <a href="?lang=${other}" hreflang="${other}" lang="${other}" aria-label="${other === 'vi' ? 'VI · Tiếng Việt' : 'EN · English'}">${other.toUpperCase()}</a>
      <a href="/login">${t.login}</a>
    </div>
  </header>
<main id="main" tabindex="-1">
<section class="hero">
  <div class="intro">
    <h1>${t.headline} <em>${t.accent}</em></h1>
    <p>${t.summary}</p>
    <a class="pill" href="/login">${t.start} ${arrow}</a>
  </div>
  ${valley}
</section>
  <section class="tour" id="tour">
    <h2>${t.story}</h2>
    <a href="/products">${t.tour} ${arrow}</a>
  </section>
  ${chapters(t)}
  <section class="end">
    <h2>${t.closing}</h2>
    <a href="/login" class="pill">${t.start} ${arrow}</a>
    <p>${t.worldsCopy} <a href="/worlds">${t.worlds} ${arrow}</a></p>
  </section>
</main>
<footer>
  ${brand('lazy')}
  <nav aria-label="${t.footer}">
    <a href="/products">${t.products}</a><a href="/pricing">${t.price}</a><a href="/about">${t.about}</a>
    <a href="/contact">${t.contact}</a><a href="/privacy">${t.privacy}</a><a href="/terms">${t.terms}</a>
  </nav>
</footer>
</body>
</html>`;
}

// Only static, escaped bundle strings enter the documents. Requests select a complete variant.
export const documents = {
  en: render('en', en.flagship),
  vi: render('vi', vi.flagship),
};
