import { pageAddress } from './pages';

/**
 * Whether everybody is offered the desktop app. While only Tuturuuu (Dev) takes
 * the link, a browser is offered it after a visit with `?open_in_app=1`.
 */
export const OPEN_IN_APP_FOR_ALL: boolean = false;

const TRY = 'tuturuuu.open-in-app.try';
const ALWAYS = 'tuturuuu.open-in-app.always';
const CLOSED = 'tuturuuu.open-in-app.closed';
const ORIGIN = 'https://tuturuuu.com';

type Here = { hostname: string; pathname: string; search: string };
type Browser = { userAgent: string; maxTouchPoints: number };

/** The link for the page that is shown, when a desktop app can open it. */
export function appLink(
  { hostname, pathname, search }: Here,
  { userAgent, maxTouchPoints }: Browser,
  insideApp: boolean
): string | null {
  // An iPad calls itself a Macintosh and has a touch screen.
  const mac = userAgent.includes('Macintosh') && !(maxTouchPoints > 1);
  if (insideApp || !mac || hostname !== 'tuturuuu.com') return null;
  const page = pageAddress(
    `${pathname.slice(1)}${askedForBrowser(search).rest}`
  );
  return page && `tuturuuu-desktop://open/${page.slice(ORIGIN.length + 1)}`;
}

/**
 * `openInBrowser=1` and `native=0` mean that the page is to stay here: an app
 * sends them so that the browser never hands the page back.
 */
export function askedForBrowser(search: string): {
  stay: boolean;
  rest: string;
} {
  const query = new URLSearchParams(search);
  const stay =
    query.get('openInBrowser') === '1' || query.get('native') === '0';
  query.delete('openInBrowser');
  query.delete('native');
  query.delete('open_in_app');
  const rest = query.toString();
  return { stay, rest: rest && `?${rest}` };
}

/** Only this browser remembers these, and blocked storage remembers nothing. */
function read(store: () => Storage, key: string): boolean {
  try {
    return store().getItem(key) === '1';
  } catch {
    return false;
  }
}

function write(store: () => Storage, key: string, on: boolean): void {
  try {
    if (on) store().setItem(key, '1');
    else store().removeItem(key);
  } catch {
    // Nothing is remembered.
  }
}

const local = () => window.localStorage;
const tab = () => window.sessionStorage;

export const preference = {
  offered(search: string): boolean {
    const asked = new URLSearchParams(search).get('open_in_app');
    if (asked === '1' || asked === '0') write(local, TRY, asked === '1');
    return OPEN_IN_APP_FOR_ALL || read(local, TRY);
  },
  always: () => read(local, ALWAYS),
  setAlways: (on: boolean) => write(local, ALWAYS, on),
  closed: () => read(tab, CLOSED),
  close: () => write(tab, CLOSED, true),
};

/**
 * "Always" hands over a page only when somebody arrived on it: not on a reload,
 * not on Back, and not while moving around the website.
 */
export function arrived(
  navigation: string | undefined,
  referrer: string,
  search: string
): boolean {
  if (askedForBrowser(search).stay) return false;
  if (navigation && navigation !== 'navigate') return false;
  return !(referrer === ORIGIN || referrer.startsWith(`${ORIGIN}/`));
}
