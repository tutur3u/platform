import sorbet from '@tuturuuu/ui/sorbet-tokens.json';
import { createPageMetadata } from '@tuturuuu/utils/common/page-metadata';
import { aboutStyles } from '@/components/landing/flagship/about-styles';
import {
  compact,
  escapeCopy,
  escapeText as esc,
  type Locale,
} from '@/components/landing/flagship/copy';
import { people } from '@/components/landing/flagship/demo-art';
import { previewStyles } from '@/components/landing/flagship/demo-styles';
import { fonts, latin, vietnamese } from '@/components/landing/flagship/media';
import { motion } from '@/components/landing/flagship/motion';
import { openingStyles } from '@/components/landing/flagship/opening-styles';
import { footer, navigation } from '@/components/landing/flagship/navigation';
import { shell } from '@/components/landing/flagship/shell-styles';
import { palette } from '@/components/landing/flagship/theme';
import { tourStyles } from '@/components/landing/flagship/tour-styles';
import { siteConfig } from '@/constants/configs';
import { downloadCopy, messages } from './copy';
import { downloadDestinations } from './header';
import { copyScript, inline, openScript } from './script';
import { downloadStyles } from './styles';

const SITE = 'https://tuturuuu.com';

// The head the page metadata API would write: page fields come from the same
// helper as every other marketing page, site fields match the root layout.
function head(locale: Locale) {
  const t = downloadCopy(locale);
  const { alternates, openGraph, robots, twitter, title, description } =
    createPageMetadata({
      baseUrl: siteConfig.url,
      siteName: siteConfig.name,
      indexable: true,
      locale,
      pathname: '/download',
      title: t('title'),
      description: t('description'),
    });
  const [image] = openGraph.images;
  const { googleBot } = robots ?? {};
  const list = (value: object | undefined) =>
    Object.entries(value ?? {})
      .map(([key, on]) =>
        typeof on === 'boolean'
          ? `${on ? '' : 'no'}${key}`
          : `${key.toLowerCase()}:${on}`
      )
      .join(', ');
  const names: [string, string][] = [
    ['description', description],
    ['application-name', 'Tuturuuu'],
    ['referrer', 'origin-when-cross-origin'],
    [
      'keywords',
      'Tuturuuu,business management platform,AI productivity,team collaboration,workflow automation,workspace management',
    ],
    ['author', 'Tuturuuu'],
    ['creator', 'Tuturuuu'],
    ['publisher', 'Tuturuuu'],
    ['format-detection', 'telephone=no, address=no, email=no'],
    ['robots', list({ index: robots?.index, follow: robots?.follow })],
    ['googlebot', list(googleBot)],
    ['twitter:card', twitter.card],
    ['twitter:site', twitter.site],
    ['twitter:title', twitter.title],
    ['twitter:description', twitter.description],
    ['twitter:creator', twitter.creator],
    ['twitter:image', twitter.images[0]!],
    ['mobile-web-app-capable', 'yes'],
    ['apple-mobile-web-app-title', 'Tuturuuu'],
    ['apple-mobile-web-app-status-bar-style', 'default'],
  ];
  const properties: [string, string | number][] = [
    ['og:title', openGraph.title],
    ['og:description', openGraph.description],
    ['og:url', openGraph.url],
    ['og:site_name', openGraph.siteName],
    ['og:type', openGraph.type],
    ['og:locale', openGraph.locale],
    ['og:image', image!.url],
    ['og:image:width', image!.width],
    ['og:image:height', image!.height],
    ['og:image:alt', image!.alt],
    ['og:locale:alternate', openGraph.alternateLocale[0]!],
  ];
  const tags = [
    `<title>${esc(title)} | Tuturuuu</title>`,
    ...names.map(([k, v]) => `<meta name="${k}" content="${esc(v)}">`),
    ...properties.map(
      ([k, v]) => `<meta property="${k}" content="${esc(String(v))}">`
    ),
    `<link rel="author" href="${SITE}">`,
    `<link rel="shortcut icon" href="${SITE}/favicon-16x16.png">`,
    `<link rel="icon" href="${SITE}/favicon.ico">`,
    `<link rel="apple-touch-icon" href="${SITE}/apple-touch-icon.png">`,
    '<link rel="manifest" href="/manifest.webmanifest">',
    `<link rel="canonical" href="${alternates.canonical}">`,
    ...Object.entries(alternates.languages ?? {}).map(
      ([lang, href]) =>
        `<link rel="alternate" hreflang="${lang}" href="${href}">`
    ),
  ];
  return tags.join('\n');
}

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
${head(locale)}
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
