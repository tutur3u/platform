export const PRODUCT_NAME = 'Tuturuuu (Nightly)';
/**
 * The first name of the app. The data folder and the keychain entry that
 * protects the sign-in keep it, so a new name signs nobody out.
 */
export const DATA_NAME = 'Tuturuuu Desktop Nightly';
/** A run from source never opens the data or the keychain entry of the app. */
const SOURCE_DATA_NAME = 'Tuturuuu Desktop Development';

export function dataName(isPackaged: boolean): string {
  return isPackaged ? DATA_NAME : SOURCE_DATA_NAME;
}

export const BUNDLE_ID = 'com.tuturuuu.desktop';
export const PROTOCOL_SCHEME = 'com.tuturuuu.desktop';

export const APP_ORIGIN = 'https://tuturuuu.com';
export const MEET_ORIGIN = 'https://meet.tuturuuu.com';

/** Websites read brackets in a browser's name as a comment, so they go out. */
export function browserName(userAgent: string): string {
  return userAgent.replace(
    `${PRODUCT_NAME.replaceAll(' ', '')}/`,
    `${DATA_NAME.replaceAll(' ', '')}/`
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
 * cannot return here, so the app points to the email code instead.
 */
export const BROWSER_SIGN_IN_READY: boolean = false;

/** Releases of this app alone. The updater refuses a feed anywhere else. */
export const UPDATE_RELEASES_URL =
  'https://github.com/tutur3u/platform/releases/download/desktop-nightly-';
/** Null turns updates off. */
export const UPDATE_FEED_URL: string | null =
  `${UPDATE_RELEASES_URL}latest/releases.json`;
export const UPDATE_INTERVAL_MS = 60 * 60 * 1000;
