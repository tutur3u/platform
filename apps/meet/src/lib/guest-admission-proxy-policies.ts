import type { ProxyRoutePolicy } from '@tuturuuu/utils/api-proxy-guard';

const guestAdmissionPath =
  /^\/api\/meet-call\/[0-9a-zA-Z-]{1,64}\/guest(\/human-check(?:\/verify)?)?$/u;

export const guestAdmissionProxyPolicies: ProxyRoutePolicy[] = [
  // Event-work admission spends two join POSTs per guest. A 70-person
  // burst spends 140, leaving 60 requests for retries in the same minute.
  { key: 'meet-guest-join', suffix: undefined, multiplier: 2 },
  { key: 'meet-guest-human-check', suffix: '/human-check', multiplier: 1 },
  {
    key: 'meet-guest-human-check-verify',
    suffix: '/human-check/verify',
    multiplier: 1,
  },
].map<ProxyRoutePolicy>(({ key, suffix, multiplier }) => ({
  key,
  matches: (req) => {
    if (req.method !== 'POST') return false;
    const match = guestAdmissionPath.exec(req.nextUrl.pathname);
    return match !== null && match[1] === suffix;
  },
  // Preserve a bounded address bucket when no guest or account is verified.
  sharedEgressAggregate: 1,
  rateLimits: {
    get: [],
    mutate: [
      { window: 'minute', duration: '1 m', limit: 100 * multiplier },
      { window: 'hour', duration: '1 h', limit: 400 * multiplier },
      { window: 'day', duration: '1 d', limit: 1200 * multiplier },
    ],
  },
}));
