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
import { pricing, type StateOf } from './pricing';
import { priceStyles } from './pricing-styles';
import { shell } from './shell-styles';
import { storyStyles } from './story-styles';
import { palette } from './theme';
import { type Demos, tour } from './tour';
import { tourStyles } from './tour-styles';

const preload = (url: string) =>
  `<link rel="preload" href="${url}" as="font" type="font/woff2" crossorigin>`;

/** Whether the page carries the plans. Without them Pricing opens /pricing. */
export type Plans = 'hidden' | 'shown';

export function page(
  t: Copy,
  locale: Locale,
  demos: Demos,
  plans: Plans,
  head: string,
  stateOf?: StateOf
) {
  return `<!doctype html>
<html lang="${locale}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
${preload(latin)}${locale === 'vi' ? preload(vietnamese) : ''}
${head}
<meta name="color-scheme" content="light dark">
<meta name="theme-color" media="(prefers-color-scheme: light)" content="${sorbet.hues.yellow.light.fill}">
<meta name="theme-color" media="(prefers-color-scheme: dark)" content="${sorbet.hues.purple.dark.fill}">
<style>${compact(`${fonts}${palette}${shell}${tourStyles}${previewStyles}${productStyles}${aboutStyles}${plans === 'shown' ? priceStyles : ''}${openingStyles}${motion}${storyStyles}`)}</style>
</head>
<body>
${people}
${navigation(t, locale, tourDestinations(t, plans === 'shown'))}
<main id="main" tabindex="-1">
  ${tour(t, demos)}
  ${directory(t)}
  ${plans === 'shown' ? pricing(t, locale, stateOf) : ''}
  ${openSource(t)}
  ${closing(t)}
</main>
${footer(t)}
</body>
</html>`;
}
