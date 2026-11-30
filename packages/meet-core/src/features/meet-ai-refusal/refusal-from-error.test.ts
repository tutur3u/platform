import { expect, it } from 'vitest';
import {
  meetAiRefusalFromError,
  refusalCooldownSeconds,
  safeRefusalHref,
} from './refusal-from-error';

it('keeps a structured refusal and drops links the viewer may not use', () => {
  expect(
    meetAiRefusalFromError({
      code: 'out_of_credits',
      meetAiRefusal: {
        code: 'out_of_credits',
        viewerCanManageCredits: false,
        billingPath: '/ws/billing',
      },
    })
  ).toEqual({ code: 'out_of_credits', viewerCanManageCredits: false });
  expect(
    meetAiRefusalFromError({
      meetAiRefusal: {
        code: 'owner_must_enable',
        viewerIsOwner: true,
        enablePath: '/ws/settings/mira',
        retryWithNewRequestId: 'yes',
      },
    })
  ).toEqual({
    code: 'owner_must_enable',
    viewerIsOwner: true,
    enablePath: '/ws/settings/mira',
  });
});

it('accepts only app paths and https Tuturuuu links', () => {
  expect(safeRefusalHref('/ws/billing')).toBe('/ws/billing');
  expect(safeRefusalHref('https://tuturuuu.com/ws/billing')).toBe(
    'https://tuturuuu.com/ws/billing'
  );
  for (const unsafe of [
    '//evil.example/billing',
    '/\\evil.example',
    'javascript:alert(1)',
    'https://tuturuuu.com.evil.example/',
    'http://tuturuuu.com/billing',
    42,
  ])
    expect(safeRefusalHref(unsafe)).toBeUndefined();
});

it('maps older error codes and statuses to specific states', () => {
  expect(
    meetAiRefusalFromError({ code: 'MIRA_PRIVATE_REQUEST_FAILED' })
  ).toEqual({ code: 'temporary_error_retry', retryWithNewRequestId: true });
  expect(meetAiRefusalFromError({ code: 'ai_consent_required' }).code).toBe(
    'ai_data_consent_required'
  );
  expect(meetAiRefusalFromError({ status: 402 }).code).toBe('out_of_credits');
  expect(meetAiRefusalFromError({ status: 429 }).code).toBe('rate_limited');
  expect(
    meetAiRefusalFromError({ meetAiRefusal: { code: 'unknown' } }).code
  ).toBe('temporary_error_retry');
  expect(meetAiRefusalFromError({ code: 'output_limit' })).toEqual({
    code: 'output_limit',
  });
  expect(meetAiRefusalFromError({ code: 'terms_required' })).toEqual({
    code: 'terms_required',
  });
  expect(meetAiRefusalFromError(new TypeError('Failed to fetch')).code).toBe(
    'temporary_error_retry'
  );
});

it('bounds the rate-limit cooldown', () => {
  expect(refusalCooldownSeconds({ retryAfter: 3 })).toBe(3);
  expect(refusalCooldownSeconds({ retryAfter: 9999 })).toBe(120);
  expect(refusalCooldownSeconds({})).toBe(10);
});
