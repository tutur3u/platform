export const PRODUCT_NAME = 'Tuturuuu';
/**
 * The data folder and the keychain entry that protects the sign-in keep this
 * name, so a new name of the app signs nobody out. Each of our apps has its
 * own. "Tuturuuu Desktop Nightly" belongs to previews before 0.1.7, which had
 * this bundle ID, and "Tuturuuu Nightly" to the later ones; this app never
 * opens those folders or their entries.
 */
export const DATA_NAME = 'Tuturuuu Desktop';
/** The name says which releases this app gets. Only those for all have none. */
export const channelOf = (product: string): string | null =>
  product.match(/\((.+)\)$/)?.[1] ?? null;
/** Websites know the app by this name, which has nothing to do with its data. */
const BROWSER_NAME = 'TuturuuuDesktop';
/** A run from source never opens the data or the keychain entry of the app. */
const SOURCE_DATA_NAME = 'Tuturuuu Desktop Development';

/**
 * Nor does a start with a switch: see plain-start.ts. It follows the name
 * above, so two of our apps never share this folder or its entry either.
 */
const SWITCHED_DATA_NAME = `${DATA_NAME} Test`;

export function dataName(isPackaged: boolean, isPlain: boolean): string {
  if (!isPackaged) return SOURCE_DATA_NAME;
  return isPlain ? DATA_NAME : SWITCHED_DATA_NAME;
}

export const BUNDLE_ID = 'com.tuturuuu.desktop';
export const PROTOCOL_SCHEME = 'com.tuturuuu.desktop';

export const APP_ORIGIN = 'https://tuturuuu.com';
export const MEET_ORIGIN = 'https://meet.tuturuuu.com';

/** Websites read brackets in a browser's name as a comment, so they go out. */
export function browserName(userAgent: string): string {
  return userAgent.replace(
    `${PRODUCT_NAME.replaceAll(' ', '')}/`,
    `${BROWSER_NAME}/`
  );
}

/**
 * Persistent partition: Chromium owns the session cookies. Only identity.ts
 * reads one, to tell whether the person changed; it is never stored or logged.
 */
export const SESSION_PARTITION = 'persist:tuturuuu-desktop';

/** Exact hostnames that may render inside the app window. */
export const FIRST_PARTY_HOSTS: ReadonlySet<string> = new Set([
  'tuturuuu.com',
  'finance.tuturuuu.com',
  'forms.tuturuuu.com',
  'meet.tuturuuu.com',
  'calendar.tuturuuu.com',
  'tasks.tuturuuu.com',
  'marketing.tuturuuu.com',
]);

/** Production Supabase Auth endpoint every web OAuth sign-in starts from. */
export const OAUTH_START_URL =
  'https://nzamlzqfdwaaxdefwraj.supabase.co/auth/v1/authorize';
export const OAUTH_CALLBACK_URL = `${APP_ORIGIN}/api/auth/callback`;
/** A link to exactly this address opens Lumen in an app that has it. */
export const LAB_URL = `${APP_ORIGIN}/desktop/lab`;
export const LOGIN_URL = `${APP_ORIGIN}/login`;
/** The web app sends signed-out people from here to sign-in and back. */
export const START_URL = `${APP_ORIGIN}/personal`;

/** Must be listed in the Supabase Auth redirect allowlist. */
export const NATIVE_CALLBACK_URL = `${PROTOCOL_SCHEME}://login-callback`;
/**
 * Set to true once production lists that address. Until then a browser sign-in
 * cannot return here, so the app points to email and password instead.
 */
export const BROWSER_SIGN_IN_READY: boolean = false;

/**
 * Releases of this app alone. The updater refuses a feed anywhere else, and
 * macOS refuses an update that is not signed by us for this bundle ID.
 */
export const UPDATE_RELEASES_URL = 'https://tuturuuu.com/desktop/download/';
/** Null turns updates off. */
export const UPDATE_FEED_URL: string | null =
  `${UPDATE_RELEASES_URL}latest/releases.json`;
/** For a person whose updater does not work. */
export const DOWNLOAD_URL = `${APP_ORIGIN}/download`;
export const UPDATE_INTERVAL_MS = 60 * 60 * 1000;
