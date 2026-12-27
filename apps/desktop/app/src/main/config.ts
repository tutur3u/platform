export const PRODUCT_NAME = 'Tuturuuu (Nightly)';
/**
 * The data folder and the keychain entry that protects the sign-in keep this
 * name, so a new name of the app signs nobody out. Each of our apps has its
 * own. "Tuturuuu Desktop Nightly" belongs to the versions before 0.1.7, which
 * had another bundle ID; this app never opens that folder or its entry.
 */
export const DATA_NAME = 'Tuturuuu Nightly';
/** Websites know the app by this name, which has nothing to do with its data. */
const BROWSER_NAME = 'TuturuuuDesktopNightly';
/** A run from source never opens the data or the keychain entry of the app. */
const SOURCE_DATA_NAME = 'Tuturuuu Desktop Development';

/** Nor does a start with a switch: see plain-start.ts. */
const SWITCHED_DATA_NAME = 'Tuturuuu Desktop Test';

export function dataName(isPackaged: boolean, isPlain: boolean): string {
  if (!isPackaged) return SOURCE_DATA_NAME;
  return isPlain ? DATA_NAME : SWITCHED_DATA_NAME;
}

export const BUNDLE_ID = 'com.tuturuuu.desktop.nightly';
export const PROTOCOL_SCHEME = 'com.tuturuuu.desktop.nightly';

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
/**
 * Whether Lumen's page may ask for the microphone, for Dictate and Talk. Off
 * as long as the engine that comes with this app has neither.
 */
export const LUMEN_MICROPHONE: boolean = false;
/**
 * Whether Lumen's engine starts with the window once somebody has used Lumen,
 * so that its work in the background goes on. Off: it starts with a click.
 */
export const LUMEN_STARTS_ALONG: boolean = false;
/**
 * Whether the window keeps its place, and Lumen's page may choose how it opens,
 * check spelling and watch the memory of a PDF, with its shortcuts in the menu.
 */
export const LUMEN_WINDOW: boolean = false;
/**
 * Whether Lumen's engine reaches no other computer. It hears this before it
 * starts, because its work in the background begins with it.
 */
export const LUMEN_OFFLINE: boolean = false;
export const LOGIN_URL = `${APP_ORIGIN}/login`;
/** The web app sends signed-out people from here to sign-in and back. */
export const START_URL = `${APP_ORIGIN}/personal`;

export const NATIVE_CALLBACK_URL = `${PROTOCOL_SCHEME}://login-callback`;
/** Browser sign-in is off in this version. */
export const BROWSER_SIGN_IN_READY: boolean = false;

/**
 * Releases of this app alone. The updater refuses a feed anywhere else, and
 * macOS refuses an update that is not signed by us for this bundle ID.
 */
export const UPDATE_RELEASES_URL =
  'https://github.com/tutur3u/platform/releases/download/desktop-preview-';
/** Null turns updates off. */
export const UPDATE_FEED_URL: string | null =
  `${UPDATE_RELEASES_URL}latest/releases.json`;
/** For a person whose updater does not work. */
export const DOWNLOAD_URL = `${APP_ORIGIN}/download`;
export const UPDATE_INTERVAL_MS = 60 * 60 * 1000;
