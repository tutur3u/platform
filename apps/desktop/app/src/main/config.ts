export const PRODUCT_NAME = 'Tuturuuu Desktop Nightly';
export const BUNDLE_ID = 'com.tuturuuu.desktop';
export const PROTOCOL_SCHEME = 'com.tuturuuu.desktop';

export const APP_ORIGIN = 'https://tuturuuu.com';
export const MEET_ORIGIN = 'https://meet.tuturuuu.com';

/** Persistent partition: Chromium owns the session cookies, no code reads them. */
export const SESSION_PARTITION = 'persist:tuturuuu-desktop';

/** Exact hostnames that may render inside the app window. */
export const FIRST_PARTY_HOSTS: ReadonlySet<string> = new Set([
  'tuturuuu.com',
  'finance.tuturuuu.com',
  'forms.tuturuuu.com',
  'meet.tuturuuu.com',
  'calendar.tuturuuu.com',
  'tasks.tuturuuu.com',
  'docs.tuturuuu.com',
  'marketing.tuturuuu.com',
]);

/** Production Supabase Auth endpoint every web OAuth sign-in starts from. */
export const OAUTH_START_URL =
  'https://nzamlzqfdwaaxdefwraj.supabase.co/auth/v1/authorize';
export const OAUTH_CALLBACK_URL = `${APP_ORIGIN}/api/auth/callback`;
export const LOGIN_URL = `${APP_ORIGIN}/login`;

/** Must be listed in the Supabase Auth redirect allowlist. */
export const NATIVE_CALLBACK_URL = `${PROTOCOL_SCHEME}://login-callback`;

/** Null until a signed update feed exists; the updater stays inert. */
export const UPDATE_FEED_URL: string | null = null;

export const QUICK_LINKS = [
  { id: 'home', url: `${APP_ORIGIN}/`, accelerator: 'CmdOrCtrl+1' },
  {
    id: 'finance',
    url: 'https://finance.tuturuuu.com/',
    accelerator: 'CmdOrCtrl+2',
  },
  {
    id: 'forms',
    url: 'https://forms.tuturuuu.com/',
    accelerator: 'CmdOrCtrl+3',
  },
  { id: 'meet', url: `${MEET_ORIGIN}/`, accelerator: 'CmdOrCtrl+4' },
  { id: 'tasks', url: `${APP_ORIGIN}/tasks`, accelerator: 'CmdOrCtrl+5' },
] as const;
