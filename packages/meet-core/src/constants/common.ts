import { supportedLocales } from '@tuturuuu/meet-core/i18n/routing';
import { MEETING_APP } from '@tuturuuu/meet-core/runtime';
import { resolveInternalAppUrl } from '@tuturuuu/utils/app-url';
import { getLocalInternalAppUrl } from '@tuturuuu/utils/internal-domains';

// Re-export shared constants from satellite package
export {
  LOCALE_COOKIE_NAME,
  SHOW_TAILWIND_INDICATOR,
  SIDEBAR_BEHAVIOR_COOKIE_NAME,
  SIDEBAR_COLLAPSED_COOKIE_NAME,
  THEME_COOKIE_NAME,
} from '@tuturuuu/satellite/constants';

export const DEV_MODE = process.env.NODE_ENV === 'development';
export const PROD_MODE = process.env.NODE_ENV === 'production';

// App-specific constants
export const PORT = process.env.PORT || 7807;
export const CENTRAL_PORT = process.env.CENTRAL_PORT || 7803;

const DEFAULT_MEET_APP_URL = PROD_MODE
  ? `https://${MEETING_APP}.tuturuuu.com`
  : getLocalInternalAppUrl(MEETING_APP, `http://localhost:${PORT}`);
const DEFAULT_WEB_APP_URL = PROD_MODE
  ? 'https://tuturuuu.com'
  : getLocalInternalAppUrl('platform', `http://localhost:${CENTRAL_PORT}`);
const DEFAULT_CALENDAR_APP_URL = PROD_MODE
  ? 'https://calendar.tuturuuu.com'
  : getLocalInternalAppUrl('calendar', 'http://localhost:7806');
const DEFAULT_TASKS_APP_URL = PROD_MODE
  ? 'https://tasks.tuturuuu.com'
  : getLocalInternalAppUrl('tasks', 'http://localhost:7809');
const DEFAULT_DOCS_APP_URL = `${DEFAULT_WEB_APP_URL}/docs`;
const DEFAULT_SHEETS_APP_URL = `${DEFAULT_WEB_APP_URL}/sheets`;
const DEFAULT_SLIDES_APP_URL = `${DEFAULT_WEB_APP_URL}/slides`;

export const BASE_URL = resolveInternalAppUrl({
  appName: MEETING_APP,
  candidates: [
    process.env.MEET_APP_URL,
    process.env.NEXT_PUBLIC_MEET_APP_URL,
    process.env.NEXT_PUBLIC_APP_URL,
    process.env.BASE_URL,
  ],
  fallback: DEFAULT_MEET_APP_URL,
});

export const API_URL = process.env.API_URL || `${BASE_URL}/api`;

export const CALENDAR_URL = resolveInternalAppUrl({
  appName: 'calendar',
  candidates: [
    process.env.CALENDAR_APP_URL,
    process.env.NEXT_PUBLIC_CALENDAR_APP_URL,
  ],
  fallback: DEFAULT_CALENDAR_APP_URL,
});

export const TASKS_URL = resolveInternalAppUrl({
  appName: 'tasks',
  candidates: [
    process.env.TASKS_APP_URL,
    process.env.NEXT_PUBLIC_TASKS_APP_URL,
  ],
  fallback: DEFAULT_TASKS_APP_URL,
});

export const DOCS_URL = resolveInternalAppUrl({
  appName: 'docs-app',
  candidates: [process.env.DOCS_APP_URL, process.env.NEXT_PUBLIC_DOCS_APP_URL],
  fallback: DEFAULT_DOCS_APP_URL,
});

export const SHEETS_URL = resolveInternalAppUrl({
  appName: 'sheets',
  candidates: [
    process.env.SHEETS_APP_URL,
    process.env.NEXT_PUBLIC_SHEETS_APP_URL,
  ],
  fallback: DEFAULT_SHEETS_APP_URL,
});

export const SLIDES_URL = resolveInternalAppUrl({
  appName: 'slides',
  candidates: [
    process.env.SLIDES_APP_URL,
    process.env.NEXT_PUBLIC_SLIDES_APP_URL,
  ],
  fallback: DEFAULT_SLIDES_APP_URL,
});

export const TTR_URL = resolveInternalAppUrl({
  appName: 'platform',
  candidates: [
    process.env.TTR_URL,
    process.env.NEXT_PUBLIC_WEB_APP_URL,
    process.env.WEB_APP_URL,
    process.env.NEXT_PUBLIC_APP_URL,
  ],
  fallback: DEFAULT_WEB_APP_URL,
});

export const PUBLIC_PATHS = ['/verify-token'].reduce((acc: string[], path) => {
  // Add the original path
  acc.push(path);

  // Add localized paths
  const localizedPaths = supportedLocales.map((locale) => `/${locale}${path}`);
  acc.push(...localizedPaths);

  return acc;
}, []);
