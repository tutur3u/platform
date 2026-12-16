import type { ProxyRoutePolicy } from '@tuturuuu/utils/api-proxy-guard';
import { matchRoute } from '../runtime/route-match';

const SETTINGS_ROUTE = '/api/meet-call/[meetingId]/settings';

/** Matches like the router, so no spelling of the path escapes the limit. */
function isSettingsPath(pathname: string) {
  try {
    return matchRoute(SETTINGS_ROUTE, pathname) !== null;
  } catch {
    // The router refuses a malformed escape before it reaches any route.
    return false;
  }
}

/**
 * One meeting's settings have their own budget, so changing several switches
 * never uses up the requests a call needs, and no account can flood a room
 * with setting changes.
 */
export const meetingSettingsProxyPolicy: ProxyRoutePolicy = {
  key: 'meet-meeting-settings',
  matches: (req) => isSettingsPath(req.nextUrl.pathname),
  rateLimits: {
    get: [
      { window: 'minute', duration: '1 m', limit: 60 },
      { window: 'hour', duration: '1 h', limit: 600 },
      { window: 'day', duration: '1 d', limit: 3000 },
    ],
    mutate: [
      { window: 'minute', duration: '1 m', limit: 30 },
      { window: 'hour', duration: '1 h', limit: 300 },
      { window: 'day', duration: '1 d', limit: 1000 },
    ],
  },
};
