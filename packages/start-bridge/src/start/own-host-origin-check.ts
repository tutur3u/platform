import {
  type CsrfExemption,
  type CsrfMode,
  type CsrfRejectReason,
  checkCsrf,
  createCsrfReportLimiter,
} from '@tuturuuu/auth/csrf';
import { HTTP_METHODS } from '../core/endpoints';
import { isMountedLogoutPath } from './mounted-session-guard';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
const MODES: ReadonlySet<string> = new Set(['off', 'report', 'enforce']);

const shouldReport = createCsrfReportLimiter();
/** Apps whose missing or unknown setting this isolate has already logged. */
const announced = new Set<string>();

export interface OwnHostOriginCheckOptions {
  /** The app's mount name, e.g. `tasks`; it also names the setting. */
  app: string;
  /** App-relative path of the request. */
  appPath: string;
  env: unknown;
  /** App-relative paths that check the caller themselves. */
  exemptions?: readonly CsrfExemption[];
  request: Request;
  /** The pattern of the route that owns a path, for the log line. */
  routePattern?: (path: string) => string | undefined;
  /** Exact origins of other first-party pages that call this app. */
  trustedOrigins?: readonly string[];
}

/** The variable that sets an app's mode, e.g. `TTR_ORIGIN_CHECK_TASKS`. */
export function originCheckSetting(app: string) {
  return `TTR_ORIGIN_CHECK_${app.toUpperCase().replaceAll('-', '_')}`;
}

/** Logging never changes how a request is answered. */
function log(level: 'info' | 'warn', message: string, fields: object) {
  try {
    console[level](message, fields);
  } catch {
    /* The request continues without the line. */
  }
}

/** `off` unless the app's variable names a mode; anything else logs once. */
function readMode(env: unknown, app: string): CsrfMode {
  const value = (env as Record<string, unknown> | null | undefined)?.[
    originCheckSetting(app)
  ];
  const mode = typeof value === 'string' ? value.trim().toLowerCase() : '';
  if (MODES.has(mode)) return mode as CsrfMode;
  if (!announced.has(app)) {
    announced.add(app);
    log('info', '[start-bridge] origin check is off', {
      app,
      setting: value === undefined ? 'missing' : 'unknown',
    });
  }
  return 'off';
}

function findMismatch(
  path: string,
  { exemptions, request, trustedOrigins = [] }: OwnHostOriginCheckOptions
): CsrfRejectReason | null {
  const { headers, method } = request;
  // Browsers send `Origin` with every write. Servers that forward a user's
  // session send neither header, and the route's own checks decide.
  if (!headers.has('origin') && !headers.has('sec-fetch-site')) return null;
  const verdict = checkCsrf({
    allowedOrigins: [new URL(request.url).origin, ...trustedOrigins],
    // A route may fall back to the cookie when a bearer does not authenticate.
    bearerRequiresNoSessionCookie: true,
    exemptions,
    headers,
    method,
    pathname: path,
    trustedSameSiteOrigins: trustedOrigins,
  });
  return verdict.ok ? null : verdict.reason;
}

/** Logs the app, route pattern, method and kind of mismatch, nothing else. */
function reportMismatch(
  path: string,
  { app, request, routePattern }: OwnHostOriginCheckOptions,
  mismatch: CsrfRejectReason
) {
  let route = 'other';
  try {
    route = routePattern?.(path) ?? route;
  } catch {
    /* A path that cannot be decoded has no route. */
  }
  const method = (HTTP_METHODS as readonly string[]).includes(request.method)
    ? request.method
    : 'other';
  if (!shouldReport(`${app}|${route}|${method}|${mismatch}`)) return;
  log('warn', '[start-bridge] write from another origin', {
    app,
    route,
    method,
    mismatch,
  });
}

/**
 * Origin check for browser writes to `/api` on an app's own host, before the
 * app's `proxy.ts`. Returns the refusal, or `null` to continue.
 *
 * `TTR_ORIGIN_CHECK_<APP>` picks the mode: `off` does nothing, `report` logs
 * and always continues, `enforce` answers 403. Requests without a session
 * cookie (the phone app, the CLI, webhooks, cron jobs, API keys) continue.
 * Mounted requests have their own check, which is always on.
 */
export function refuseOtherOriginWrite(
  options: OwnHostOriginCheckOptions
): Response | null {
  if (SAFE_METHODS.has(options.request.method)) return null;
  // The route matcher ignores repeated slashes, so this does too.
  const path = options.appPath.replace(/\/{2,}/gu, '/');
  if (path !== '/api' && !path.startsWith('/api/')) return null;
  // Sign-out checks its own origins, including the central sign-out page.
  if (isMountedLogoutPath(path)) return null;

  const mode = readMode(options.env, options.app);
  if (mode === 'off') return null;
  if (mode === 'report') {
    try {
      const mismatch = findMismatch(path, options);
      if (mismatch) reportMismatch(path, options, mismatch);
    } catch {
      /* Report mode answers exactly like off. */
    }
    return null;
  }

  const mismatch = findMismatch(path, options);
  if (!mismatch) return null;
  reportMismatch(path, options, mismatch);
  return Response.json(
    { code: 'CSRF_REJECTED', error: 'Cross-origin request rejected' },
    { headers: { 'Cache-Control': 'no-store' }, status: 403 }
  );
}
