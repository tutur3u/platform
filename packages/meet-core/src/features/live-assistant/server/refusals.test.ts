import { MeetAiRefusalCode as Code } from '@tuturuuu/internal-api/meet-ai-refusal';
import { beforeEach, expect, it, vi } from 'vitest';

const { owner, permissions } = vi.hoisted(() => ({
  owner: vi.fn(),
  permissions: vi.fn(),
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getPermissions: permissions,
}));
vi.mock('server-only', () => ({}));
vi.mock('./mira-attestation', () => ({ readMiraWorkspaceOwnerId: owner }));

import { canDescribeMeetAiRefusal, meetAiRefusal } from './refusals';

const viewer = {
  userId: 'owner',
  workspaceId: 'd290f1ee-6c54-4b01-90e6-d701748f0851',
  meetingId: '1f93de4c-aa24-4567-a9f7-cadb0123b8df',
  isHost: false,
};

beforeEach(() => {
  vi.resetAllMocks();
  owner.mockResolvedValue('owner');
});

it.each([Code.OwnerMustEnable, Code.TermsRequired, Code.ModelNotOnPlan])(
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

it('returns the host billing path with a verified subscription permission', async () => {
  const containsPermission = vi.fn(
    (permission: string) => permission === 'manage_subscription'
  );
  permissions.mockResolvedValue({ containsPermission });
  const recipient = { ...viewer, userId: 'authorized-billing-manager' };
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
  expect(permissions).toHaveBeenCalledWith({
    wsId: viewer.workspaceId,
    user: { id: recipient.userId, email: null },
  });
  expect(containsPermission).toHaveBeenCalledWith('manage_subscription');
});

it('omits billing capabilities for a host without permission or with a failed lookup', async () => {
  const host = { ...viewer, userId: 'host', isHost: true };
  permissions
    .mockResolvedValueOnce({ containsPermission: () => false })
    .mockRejectedValueOnce(new Error('lookup failed'));
  for (const recipient of [host, host, undefined]) {
    expect(
      await meetAiRefusal({
        status: 402,
        code: 'MIRA_CREDITS_UNAVAILABLE',
        viewer: recipient,
      })
    ).toEqual({ code: Code.OutOfCredits });
  }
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
