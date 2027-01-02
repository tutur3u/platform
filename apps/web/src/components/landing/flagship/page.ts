import { people } from './demo-art';
import { previewStyles } from './demo-styles';
import { productStyles } from './product-styles';
import sorbet from '@tuturuuu/ui/sorbet-tokens.json';
import { closing, directory, openSource } from './about';
import { aboutStyles } from './about-styles';
import { compact, type Copy, type Locale } from './copy';
import { fonts, latin, vietnamese } from './media';
import { motion } from './motion';
import { openingStyles } from './opening-styles';
import { footer, navigation, tourDestinations } from './navigation';
import { pricing } from './pricing';
import { priceStyles } from './pricing-styles';
import { shell } from './shell-styles';
import { storyStyles } from './story-styles';
import { palette } from './theme';
import { type Demos, tour } from './tour';
import { tourStyles } from './tour-styles';

const base = 'https://tuturuuu.com/home/new';
const preload = (url: string) =>
  `<link rel="preload" href="${url}" as="font" type="font/woff2" crossorigin>`;

export type Plans = 'hidden' | 'upcoming' | 'live';

export function page(t: Copy, locale: Locale, demos: Demos, plans: Plans) {
  return `<!doctype html>
<html lang="${locale}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
${preload(latin)}${locale === 'vi' ? preload(vietnamese) : ''}
<title>${t.title}</title>
<meta name="description" content="${t.summary}">
<link rel="icon" type="image/png" sizes="32x32" href="/favicon-32x32.png">
<meta name="color-scheme" content="light dark">
<meta name="theme-color" media="(prefers-color-scheme: light)" content="${sorbet.hues.yellow.light.fill}">
<meta name="theme-color" media="(prefers-color-scheme: dark)" content="${sorbet.hues.purple.dark.fill}">
<link rel="canonical" href="${base}?lang=${locale}">
<link rel="alternate" hreflang="en" href="${base}?lang=en">
<link rel="alternate" hreflang="vi" href="${base}?lang=vi">
<link rel="alternate" hreflang="x-default" href="${base}">
<meta property="og:title" content="${t.title}">
<meta property="og:description" content="${t.summary}">
<meta property="og:type" content="website">
<meta property="og:url" content="${base}?lang=${locale}">
<meta property="og:image" content="https://tuturuuu.com/media/logos/og-image.jpg">
<style>${compact(`${fonts}${palette}${shell}${tourStyles}${previewStyles}${productStyles}${aboutStyles}${plans === 'hidden' ? '' : priceStyles}${openingStyles}${motion}${storyStyles}`)}</style>
</head>
<body>
${people}
${navigation(t, locale, tourDestinations(t, plans !== 'hidden'))}
<main id="main" tabindex="-1">
  ${tour(t, demos)}
  ${directory(t)}
  ${plans === 'hidden' ? '' : pricing(t, locale, plans === 'upcoming')}
  ${openSource(t)}
  ${closing(t)}
</main>
${footer(t)}
</body>
</html>`;
}
