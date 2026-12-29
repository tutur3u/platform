import { escapeText, type Locale } from '@/components/landing/flagship/copy';
import type { Destinations } from '@/components/landing/flagship/navigation';
import { messages } from './copy';

type Label = keyof (typeof messages)['en']['common'];

// The Resources menu of the marketing header. `route.test.ts` keeps it equal
// to `useNavigation`, which is a client hook with icons.
const resources: readonly (readonly [string, Label | 'portfolio'])[] = [
  ['/portfolio', 'portfolio'],
  ['/blog', 'blog'],
  ['/changelog', 'changelog'],
  ['/careers', 'careers'],
  ['/partners', 'partners'],
  ['/contributors', 'contributors'],
  ['/security', 'security'],
  ['https://tools.tuturuuu.com/random', 'random_generator'],
  ['/branding', 'branding'],
  ['/design', 'ui'],
  ['https://docs.tuturuuu.com', 'documentation'],
];

/** The flagship header, with the marketing links visitors use on this page. */
export function downloadDestinations(
  locale: Locale,
  nightly = false
): Destinations {
  const { common, flagship, 'marketing-nav': marketing } = messages[locale];
  const link = (href: string, label: string) =>
    `<a href="${href}">${escapeText(label)}</a>`;
  const more = resources
    .map(([href, key]) =>
      link(
        href,
        key === 'portfolio' ? marketing.portfolio : String(common[key])
      )
    )
    .join('');
  const products = link('/products', flagship.products);
  const rest =
    link('/?hash-nav=1#pricing', flagship.price) +
    link('/about', flagship.about) +
    link('/contact', common.contact);
  const label = escapeText(common.resources);

  return {
    links: `${products}<button type="button" class="dl-more" popovertarget="resources">${label}<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg></button><div class="dl-menu" id="resources" popover>${more}</div>${rest}`,
    menu: `${products}${rest}<details class="dl-sub"><summary>${label}</summary><div>${more}</div></details>`,
    language: (code) => `/${code}/download${nightly ? '?channel=nightly' : ''}`,
  };
}
