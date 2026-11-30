import { MeetAiRefusalCode as Code } from '@tuturuuu/internal-api/meet-ai-refusal';
import { beforeEach, expect, it, vi } from 'vitest';

const owner = vi.hoisted(() => vi.fn());
vi.mock('server-only', () => ({}));
vi.mock('./mira-attestation', () => ({ readMiraWorkspaceOwnerId: owner }));

import { canDescribeMeetAiRefusal, meetAiRefusal } from './refusals';

const viewer = {
  userId: 'owner',
  workspaceId: 'd290f1ee-6c54-4b01-90e6-d701748f0851',
  meetingId: '1f93de4c-aa24-4567-a9f7-cadb0123b8df',
  isHost: false,
};

beforeEach(() => owner.mockResolvedValue('owner'));

it.each([Code.OwnerMustEnable, Code.TermsRequired])(
  'returns a safe owner link for %s',
  async (code) => {
    expect(await meetAiRefusal({ status: 403, code, viewer })).toEqual({
      code,
      viewerIsOwner: true,
      enablePath: expect.stringMatching(/^\/r\/[a-z0-9-]+\?settingsTab=mira$/i),
    });
    expect(
      await meetAiRefusal({
        status: 403,
        code,
        viewer: { ...viewer, userId: 'attendee' },
      })
    ).toEqual({
      code,
      viewerIsOwner: false,
    });
  }
);

it('returns the hosting workspace billing path only to the owner or host', async () => {
  for (const recipient of [viewer, { ...viewer, userId: 'host', isHost: true }])
    expect(
      await meetAiRefusal({
        status: 402,
        code: 'MIRA_CREDITS_UNAVAILABLE',
        viewer: recipient,
      })
    ).toEqual({
      code: Code.OutOfCredits,
      viewerCanManageCredits: true,
      billingPath: `/${viewer.workspaceId}/billing`,
    });
  expect(
    await meetAiRefusal({ status: 402, code: 'MIRA_CREDITS_UNAVAILABLE' })
  ).toEqual({
    code: Code.OutOfCredits,
    viewerCanManageCredits: false,
  });
});

it.each([
  ['MIRA_DEPLOYMENT_DISABLED', 403, Code.OperatorDisabled],
  ['MIRA_PRIVATE_PROVIDER_FAILED', 502, Code.TemporaryErrorRetry],
  ['MIRA_CONSENT_REQUIRED', 403, Code.ConsentRequired],
  ['MIRA_ACCOUNT_CONFIRMATION_REQUIRED', 403, Code.AccountConfirmationRequired],
  ['ai_consent_required', 403, Code.AiDataConsentRequired],
  ['MIRA_ACCOUNT_UNAVAILABLE', 403, Code.AccountIneligible],
  ['MIRA_PRIVATE_JOIN_REQUIRED', 403, Code.MeetingUnavailable],
  ['MIRA_PRIVATE_RATE_LIMITED', 429, Code.RateLimited],
  ['MEET_AI_CREDITS_DAILY_LIMIT', 402, Code.DailyCreditLimit],
  ['MEET_AI_MODEL_NOT_ON_PLAN', 402, Code.ModelNotOnPlan],
  ['MIRA_PRIVATE_CONTENT_FILTERED', 422, Code.ContentFiltered],
  ['MIRA_PRIVATE_OUTPUT_LIMIT', 422, Code.OutputLimit],
  ['MIRA_PRIVATE_MODEL_UNAVAILABLE', 503, Code.ModelUnavailable],
])('publishes the stable refusal for %s', async (code, status, expected) => {
  expect(canDescribeMeetAiRefusal(code)).toBe(true);
  expect(await meetAiRefusal({ code, status, viewer })).toEqual({
    code: expected,
  });
});

it('permits a new ID only once the previous receipt is terminal', async () => {
  expect(
    await meetAiRefusal({ status: 422, code: 'MIRA_PRIVATE_REQUEST_FAILED' })
  ).toEqual({
    code: Code.TemporaryErrorRetry,
    retryWithNewRequestId: true,
  });
  expect(
    await meetAiRefusal({ status: 503, code: 'MIRA_PRIVATE_PROVIDER_FAILED' })
  ).toEqual({
    code: Code.TemporaryErrorRetry,
  });
  expect(
    await meetAiRefusal({
      status: 502,
      code: 'MIRA_PRIVATE_PROVIDER_FAILED',
      terminalReceipt: true,
    })
  ).toEqual({ code: Code.TemporaryErrorRetry, retryWithNewRequestId: true });
});
