import type { OpenId } from '../../shared/apps/list.ts';
import { isShopName } from '../../shared/apps/shop.ts';
import { placeOf } from '../app-place.ts';
import { APP_ORIGIN } from '../config.ts';

/** Apps with one address for everyone. The others open in a workspace. */
const SINGLE: Partial<Record<OpenId, string>> = {
  meet: '/meet/personal/meetings',
  mira: '/mira',
  // Its page is the one of Mira.
  rewise: '/mira',
  // The website has no page of their own for these two yet.
  hive: '/worlds',
  mind: '/worlds',
  parley: '/parley',
  research: '/research',
  lms: '/lms',
  nova: '/nova',
  colab: '/colab',
  storefront: '/storefront/demo',
  git: '/git',
  tools: '/tools',
  worlds: '/worlds',
};

/**
 * The website has these two only under a host of their own. The window does not
 * show those hosts, so they open in the system browser.
 */
const PAY = 'https://pay.tuturuuu.com';
const INVENTORY = 'https://inventory.tuturuuu.com';

/** Anything else, such as "..", would lead to another page of the website. */
const WORKSPACE = /^[\w-]+$/;

/** The first page of a web app in the open workspace. Lumen has none. */
export function appAddress(
  app: Exclude<OpenId, 'lumen'>,
  openWorkspace: string | null
): string {
  const workspace =
    openWorkspace && WORKSPACE.test(openWorkspace) ? openWorkspace : 'personal';
  // Pay's page chooses the workspace whose bills it shows.
  if (app === 'pay') return `${PAY}/dashboard?source=sidebar-apps`;
  if (app === 'inventory')
    return `${INVENTORY}/${workspace}?source=sidebar-apps`;
  const inWorkspace: Partial<Record<OpenId, string>> = {
    tasks: `/tasks/${workspace}/tasks`,
    mail: `/mail/${workspace}/inbox`,
    // A page of the workspace, not an app with an address of its own.
    notes: `/${workspace}/notes`,
    habits: `/${workspace}/habits`,
    vision: `/${workspace}/vision`,
    shortener: `/${workspace}/link-shortener`,
  };
  const path = SINGLE[app] ?? inWorkspace[app] ?? `/${app}/${workspace}`;
  return `${APP_ORIGIN}${path}?source=sidebar-apps`;
}

/**
 * The page of one shop, or null if this is no name of a shop. It means exactly
 * this page, so it is not marked as a link to the app: with the mark, a shop
 * that is open already would stay in front instead.
 */
export function shopAddress(name: unknown): string | null {
  if (!isShopName(name)) return null;
  const address = `${APP_ORIGIN}/storefront/${name}`;
  // The window takes some words for a step of the sign-in.
  return placeOf(address)?.app === 'storefront' ? address : null;
}
