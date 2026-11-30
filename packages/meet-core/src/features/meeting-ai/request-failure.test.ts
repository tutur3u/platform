import { describe, expect, it } from 'vitest';
import {
  meetingAiCreditReason,
  meetingAiGenerationFailureCode,
  meetingAiRequestFailure,
} from './request-failure';

describe('safe meeting AI failure guidance', () => {
  it.each([
    [402, undefined, 'failure_credits'],
    [403, undefined, 'failure_access'],
    [409, undefined, 'failure_conflict'],
    [409, 'MIRA_ROOM_CONSENT_REQUIRED', 'failure_mira_consent'],
    [502, 'MEET_AI_PROVIDER_LIMIT', 'failure_limit'],
    [503, undefined, 'failure_unavailable'],
    [503, 'MEET_AI_MODEL_UNAVAILABLE', 'failure_model_unavailable'],
    [402, 'model_unavailable', 'failure_model_unavailable'],
    [402, 'rate_limited', 'failure_limit'],
  ])(
    'classifies HTTP %s without raw response messages',
    (status, code, key) => {
      const result = meetingAiRequestFailure({
        status,
        code,
        message: 'synthetic-private-provider-body',
      });
      expect(result.key).toBe(key);
      expect(result.code).toBe(code ?? null);
      expect(JSON.stringify(result)).not.toContain('synthetic-private');
    }
  );
  it.each([
    ['rate_limited', null],
    ['model_unavailable', null],
    ['out_of_credits', 'credits_exhausted'],
    ['daily_credit_limit', 'credits_daily_limit'],
    ['model_not_on_plan', 'credits_model_not_on_plan'],
  ] as const)(
    'uses the billing action for %s only when relevant',
    (code, reason) => {
      expect(meetingAiCreditReason({ status: 402, code })).toBe(reason);
    }
  );
  it('drops unknown codes, invalid statuses and non-object errors', () => {
    expect(
      meetingAiRequestFailure({ status: '402', code: 'synthetic-private-url' })
    ).toEqual({ status: null, code: null, key: null });
    expect(meetingAiRequestFailure({ status: 1000 })).toEqual({
      status: null,
      code: null,
      key: null,
    });
    expect(meetingAiRequestFailure('synthetic-private-body')).toEqual({
      status: null,
      code: null,
      key: null,
    });
  });
  it('generation codes are fixed even for an unknown reason', () => {
    expect(meetingAiGenerationFailureCode('quota_exceeded')).toBe(
      'MEET_AI_PROVIDER_LIMIT'
    );
    expect(
      meetingAiGenerationFailureCode('synthetic-private-provider-body')
    ).toBe('MEET_AI_PROCESSING_FAILED');
  });
});
