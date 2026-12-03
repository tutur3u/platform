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

import {
  canDescribeMeetAiRefusal,
  meetAiRefusal,
  roomSearchCreditStep,
} from './refusals';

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
    expect(await meetAiRefusal({ status: 403, code, viewer })).toMatchObject({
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
    ).toMatchObject({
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
    fix: 'top_up',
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
    ).toEqual({ code: Code.OutOfCredits, fix: 'contact_admin' });
  }
});

it.each([
  ['MIRA_DEPLOYMENT_DISABLED', 403, Code.OperatorDisabled],
  ['MIRA_PRIVATE_PROVIDER_FAILED', 502, Code.TemporaryErrorRetry],
  ['MIRA_CONSENT_REQUIRED', 403, Code.ConsentRequired],
  ['MIRA_ROOM_NOTICE_MODE_STALE', 409, Code.ConsentRequired],
  ['MEET_SELF_EVIDENCE_REQUIRED', 409, Code.ConsentRequired],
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
  expect(await meetAiRefusal({ code, status, viewer })).toMatchObject({
    code: expected,
  });
});

it('requires a structured room refusal for attendee limits', async () => {
  const code = Code.MiraAttendeeLimitReached;
  expect(canDescribeMeetAiRefusal(code)).toBe(false);
  await expect(meetAiRefusal({ status: 429, code })).resolves.toEqual({
    code: Code.RateLimited,
    fix: 'retry',
  });
});

it('permits a new ID only once the previous receipt is terminal', async () => {
  expect(
    await meetAiRefusal({ status: 422, code: 'MIRA_PRIVATE_REQUEST_FAILED' })
  ).toEqual({
    code: Code.TemporaryErrorRetry,
    fix: 'retry',
    retryWithNewRequestId: true,
  });
  expect(
    await meetAiRefusal({ status: 503, code: 'MIRA_PRIVATE_PROVIDER_FAILED' })
  ).toEqual({
    code: Code.TemporaryErrorRetry,
    fix: 'retry',
  });
  expect(
    await meetAiRefusal({
      status: 502,
      code: 'MIRA_PRIVATE_PROVIDER_FAILED',
      terminalReceipt: true,
    })
  ).toEqual({
    code: Code.TemporaryErrorRetry,
    fix: 'retry',
    retryWithNewRequestId: true,
  });
});

it.each([Code.DailyCreditLimit, Code.ModelNotOnPlan])(
  '%s keeps the payer billing capability and the owner action separately',
  async (code) => {
    permissions.mockResolvedValue({ containsPermission: () => true });
    const payerWorkspaceId = '74c21735-8150-46c3-aaf8-e56ebb14dcee';
    await expect(
      meetAiRefusal({
        status: 402,
        code,
        viewer: { ...viewer, payerWorkspaceId },
      })
    ).resolves.toMatchObject({
      code,
      viewerIsOwner: true,
      viewerCanManageCredits: true,
      billingPath: `/${payerWorkspaceId}/billing`,
      fix: code === Code.ModelNotOnPlan ? 'pick_model' : 'retry',
    });
    permissions.mockRejectedValue(new Error('unavailable'));
    const neutral = await meetAiRefusal({
      status: 402,
      code,
      viewer: { ...viewer, userId: 'attendee', payerWorkspaceId },
    });
    expect(neutral).toMatchObject({ viewerIsOwner: false });
    expect(neutral).not.toHaveProperty('billingPath');
    expect(neutral).not.toHaveProperty('enablePath');
  }
);

it('keeps an unconfigured provider refusal action-less for every viewer', async () => {
  const input = { status: 503, code: Code.ProviderNotConfigured };
  await expect(meetAiRefusal({ ...input, viewer })).resolves.toEqual({
    code: input.code,
  });
  await expect(
    meetAiRefusal({ ...input, viewer: { ...viewer, userId: 'attendee' } })
  ).resolves.toEqual({ code: input.code });
});

it('suggests switching credit sources on a revoked payer', async () => {
  await expect(
    meetAiRefusal({ status: 403, code: Code.CreditSourceRevoked })
  ).resolves.toEqual({
    code: Code.CreditSourceRevoked,
    fix: 'switch_credit_source',
  });
});

it('suggests retry for a temporary model provider outage', async () => {
  await expect(
    meetAiRefusal({
      status: 503,
      code: Code.ModelUnavailable,
      providerTemporary: true,
    })
  ).resolves.toEqual({ code: Code.ModelUnavailable, fix: 'retry' });
});

it.each([true, false])(
  'attaches a Search billing link only with manage_subscription (%s)',
  async (allowed) => {
    const containsPermission = vi.fn(() => allowed);
    permissions.mockResolvedValue({ containsPermission });
    expect(await roomSearchCreditStep(viewer)).toEqual({
      type: 'tool_step',
      name: 'google_search',
      status: 'error',
      label: 'search_credits_unavailable',
      refusal: {
        code: Code.OutOfCredits,
        viewerCanManageCredits: allowed,
        ...(allowed ? { billingPath: `/${viewer.workspaceId}/billing` } : {}),
      },
    });
    expect(permissions).toHaveBeenCalledWith({
      wsId: viewer.workspaceId,
      user: { id: viewer.userId, email: null },
    });
    expect(containsPermission).toHaveBeenCalledExactlyOnceWith(
      'manage_subscription'
    );
  }
);

it('offers Meeting defaults only to a viewer who can manage workspace settings', async () => {
  const code = 'room_mira_disabled';
  permissions
    .mockResolvedValueOnce({
      withoutPermission: (permission: string) =>
        permission !== 'manage_workspace_settings',
    })
    .mockResolvedValueOnce({ withoutPermission: () => true })
    .mockRejectedValueOnce(new Error('lookup failed'));
  expect(await meetAiRefusal({ status: 403, code, viewer })).toEqual({
    code,
    settingsPath: `/${viewer.workspaceId}/meetings?settingsDialog=open&settingsTab=meet_defaults`,
  });
  for (const recipient of [viewer, viewer, undefined]) {
    expect(
      await meetAiRefusal({ status: 403, code, viewer: recipient })
    ).toEqual({ code });
  }
});
