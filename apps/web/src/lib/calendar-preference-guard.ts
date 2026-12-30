import type {
  GuardOptions,
  ProxyRoutePolicy,
} from '@tuturuuu/utils/api-proxy-guard';

import { isDesktopCheckPath } from './native-integrity/desktop-check';

const nativeIntegrityBridgeReadPolicy: ProxyRoutePolicy = {
  key: 'native-integrity-bridge',
  matches: (request) =>
    request.method === 'GET' &&
    request.nextUrl.pathname === '/native-integrity/turnstile',
  rateLimits: {
    get: [
      { window: 'minute', duration: '1 m', limit: 60 },
      { window: 'hour', duration: '1 h', limit: 240 },
      { window: 'day', duration: '1 d', limit: 1200 },
    ],
    mutate: [],
  },
};

export function calendarPreferenceGuardOptions(request: {
  method: string;
  nextUrl: { pathname: string };
}): Pick<
  GuardOptions,
  | 'prefixBase'
  | 'useVerifiedBearerActor'
  | 'diagnosticPolicyName'
  | 'routePolicies'
> {
  if (
    request.method === 'GET' &&
    request.nextUrl.pathname === '/native-integrity/turnstile'
  )
    return {
      prefixBase: 'proxy:web:native-integrity-bridge',
      routePolicies: [nativeIntegrityBridgeReadPolicy],
      useVerifiedBearerActor: true,
      diagnosticPolicyName: 'native-integrity-bridge',
    };
  if (
    request.method === 'POST' &&
    /^\/api\/v1\/native-integrity\/(?:challenge|enroll)$/u.test(
      request.nextUrl.pathname
    )
  )
    return {
      prefixBase: 'proxy:web:native-integrity',
      routePolicies: [],
      useVerifiedBearerActor: true,
      diagnosticPolicyName: 'native-integrity-challenge',
    };
  if (request.method === 'GET' && isDesktopCheckPath(request.nextUrl.pathname))
    return {
      prefixBase: 'proxy:web:desktop-check',
      routePolicies: [
        {
          key: 'desktop-check',
          matches: (req) =>
            req.method === 'GET' && isDesktopCheckPath(req.nextUrl.pathname),
          rateLimits: nativeIntegrityBridgeReadPolicy.rateLimits,
        },
      ],
      useVerifiedBearerActor: true,
      diagnosticPolicyName: 'desktop-check',
    };
  const preferences =
    (request.method === 'GET' || request.method === 'PATCH') &&
    /^\/api\/v1\/(?:users\/calendar-settings|workspaces\/[a-zA-Z0-9_-]+\/calendar-settings)$/u.test(
      request.nextUrl.pathname
    );
  return preferences
    ? {
        prefixBase: 'proxy:web:calendar-preferences',
        routePolicies: [],
        useVerifiedBearerActor: true,
        diagnosticPolicyName: 'native-calendar-preferences',
      }
    : { prefixBase: 'proxy:web:api' };
}

/** Native preferences and verification retain hard limits for staff too. */
export function handleCalendarPreferenceGuardResponse<
  T,
  R extends { method: string; nextUrl: { pathname: string } },
>(
  request: R,
  response: T,
  handleGeneralResponse: (request: R, response: T) => T | Promise<T>
): T | Promise<T> {
  return calendarPreferenceGuardOptions(request).useVerifiedBearerActor
    ? response
    : handleGeneralResponse(request, response);
}
