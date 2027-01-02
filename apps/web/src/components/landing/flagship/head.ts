import { createPageMetadata } from '@tuturuuu/utils/common/page-metadata';
import { siteConfig } from '@/constants/configs';
import { escapeText as esc, type Locale } from './copy';

const SITE = 'https://tuturuuu.com';

/**
 * The head the page metadata API would write for a document served by a route
 * handler: page fields come from the same helper as every other marketing page,
 * site fields match the root layout.
 */
export function documentHead({
  locale,
  pathname,
  title: pageTitle,
  description: pageDescription,
}: {
  locale: Locale;
  pathname: string;
  title: string;
  description: string;
}) {
  const { alternates, openGraph, robots, twitter, title, description } =
    createPageMetadata({
      baseUrl: siteConfig.url,
      siteName: siteConfig.name,
      indexable: true,
      locale,
      pathname,
      title: pageTitle,
      description: pageDescription,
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
