import { InternalApiError } from '@tuturuuu/internal-api';
import { expect, it } from 'vitest';
import {
  retryStartup,
  startupErrorKey,
  startupRefreshable,
} from './startup-error';

it('maps guest removal denials to a dedicated startup message', () => {
  expect(
    startupErrorKey(new InternalApiError('', 403, 'MEET_GUEST_REMOVED'))
  ).toBe('startup_guest_removed');
});

it('separates sign-in, blocked requests and missing meetings from outages', () => {
  expect(startupErrorKey(new InternalApiError('', 401))).toBe(
    'startup_sign_in'
  );
  expect(startupErrorKey(new InternalApiError('', 403))).toBe(
    'startup_blocked'
  );
  expect(startupErrorKey(new InternalApiError('', 404))).toBe(
    'startup_missing'
  );
  expect(startupErrorKey(new InternalApiError('', 503))).toBe(
    'startup_unavailable'
  );
});
it('retries temporary failures but never repeats a device switch or access denial', () => {
  expect(retryStartup(0, new TypeError('Failed to fetch'), false)).toBe(true);
  expect(retryStartup(1, new InternalApiError('', 503), false)).toBe(true);
  expect(retryStartup(2, new InternalApiError('', 503), false)).toBe(false);
  expect(retryStartup(0, new InternalApiError('', 403), false)).toBe(false);
  expect(retryStartup(0, new InternalApiError('', 503), true)).toBe(false);
});

it.each([
  ['MEET_HOST_PLAN_REQUIRED', 'startup_host_plan'],
  ['MEET_HOST_CANNOT_HOST', 'startup_host_unavailable'],
  ['MEET_ACCESS_EXPIRED', 'startup_access_expired'],
  ['MEET_WORKSPACE_DENIED', 'startup_workspace_denied'],
  ['MEET_PARLEY_ACCESS_REQUIRED', 'startup_parley_required'],
  ['MEET_OPEN_IN_PARLEY', 'startup_open_in_parley'],
  ['MFA_REQUIRED', 'startup_mfa_required'],
  ['access_denied', 'startup_event_denied'],
])(
  'gives the coded 403 %s its own reason instead of "blocked"',
  (code, key) => {
    expect(startupErrorKey(new InternalApiError('', 403, code))).toBe(key);
  }
);

it('keeps the generic blocked message only for uncoded or unknown 403s', () => {
  expect(startupErrorKey(new InternalApiError('', 403, 'SOMETHING_NEW'))).toBe(
    'startup_blocked'
  );
  expect(
    startupErrorKey(new InternalApiError('', 403, 'MEET_ORIGIN_REJECTED'))
  ).toBe('startup_blocked');
  expect(startupErrorKey(new InternalApiError('', 403, 'toString'))).toBe(
    'startup_blocked'
  );
});

it('offers a refresh only where a refresh can change the outcome', () => {
  expect(startupRefreshable('startup_blocked')).toBe(true);
  expect(startupRefreshable('startup_unavailable')).toBe(true);
  expect(startupRefreshable('startup_mfa_required')).toBe(true);
  expect(startupRefreshable('startup_host_plan')).toBe(false);
  expect(startupRefreshable('startup_host_unavailable')).toBe(false);
  expect(startupRefreshable('startup_workspace_denied')).toBe(false);
  expect(startupRefreshable('startup_missing')).toBe(false);
  expect(startupRefreshable('startup_guest_removed')).toBe(false);
});

it('names an event room that collides with a scenario session (409)', () => {
  const key = startupErrorKey(
    new InternalApiError('', 409, 'MEET_EVENT_ROOM_SCENARIO_CONFLICT')
  );
  expect(key).toBe('startup_event_scenario_conflict');
  expect(startupRefreshable(key)).toBe(false);
});
