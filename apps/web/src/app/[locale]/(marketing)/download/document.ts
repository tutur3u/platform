import sorbet from '@tuturuuu/ui/sorbet-tokens.json';
import { aboutStyles } from '@/components/landing/flagship/about-styles';
import {
  compact,
  escapeCopy,
  type Locale,
} from '@/components/landing/flagship/copy';
import { people } from '@/components/landing/flagship/demo-art';
import { previewStyles } from '@/components/landing/flagship/demo-styles';
import { documentHead } from '@/components/landing/flagship/head';
import { fonts, latin, vietnamese } from '@/components/landing/flagship/media';
import { motion } from '@/components/landing/flagship/motion';
import { openingStyles } from '@/components/landing/flagship/opening-styles';
import { footer, navigation } from '@/components/landing/flagship/navigation';
import { shell } from '@/components/landing/flagship/shell-styles';
import { palette } from '@/components/landing/flagship/theme';
import { tourStyles } from '@/components/landing/flagship/tour-styles';
import { downloadCopy, messages } from './copy';
import { downloadDestinations } from './header';
import { copyScript, inline, openScript } from './script';
import { downloadStyles } from './styles';

const preload = (url: string) =>
  `<link rel="preload" href="${url}" as="font" type="font/woff2" crossorigin>`;

function opening(locale: Locale, nightly = false) {
  const flagship = escapeCopy(messages[locale].flagship);
  return `<!doctype html>
<html lang="${locale}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
${preload(latin)}${locale === 'vi' ? preload(vietnamese) : ''}
${documentHead({
  locale,
  pathname: '/download',
  title: downloadCopy(locale)('title'),
  description: downloadCopy(locale)('description'),
})}
<meta name="color-scheme" content="light dark">
<meta name="theme-color" media="(prefers-color-scheme: light)" content="${sorbet.hues.yellow.light.fill}">
<meta name="theme-color" media="(prefers-color-scheme: dark)" content="${sorbet.hues.purple.dark.fill}">
<style>${compact(`${fonts}${palette}${shell}${tourStyles}${previewStyles}${aboutStyles}${openingStyles}${downloadStyles}${motion}`)}</style>
</head>
<body>
${people}
${navigation(flagship, locale, downloadDestinations(locale, nightly))}
`;
}

export const nightlyOpening = (locale: Locale) => opening(locale, true);

const closing = (locale: Locale) => `
${footer(escapeCopy(messages[locale].flagship), '')}
${inline(copyScript)}${inline(openScript)}
</body>
</html>`;

/** Everything around the release data, which does not change per request. */
export const frame: Record<Locale, { opening: string; closing: string }> = {
  en: { opening: opening('en'), closing: closing('en') },
  vi: { opening: opening('vi'), closing: closing('vi') },
};
