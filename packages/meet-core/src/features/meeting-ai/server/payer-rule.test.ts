vi.mock('../../live-assistant/server/meet-ai-credential-context', () => ({
  meetAiCredentialContext: async () => ({
    broker: {
      fetch: async () => new Response(null, { status: 500 }),
      resolveAiProvider: async () => ({
        status: 'ok' as const,
        resolution: {
          workspace: null,
          platform: { state: 'unmanaged' as const },
        },
      }),
    },
    environmentKey: () => 'fixture',
  }),
}));

import { beforeEach, expect, it, vi } from 'vitest';

// The transcript and notes payer rule end to end (#8460): the account payer
// decided from the current Auth identity, the billing workspace it maps to,
// and the credit admission that checks that workspace's plan.
const check = vi.hoisted(() => vi.fn());
vi.mock('server-only', () => ({}));
vi.mock('@tuturuuu/ai/credits/check-credits', () => ({
  checkAiCredits: check,
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({}));
vi.mock('./access', () => ({
  MeetAiError: class extends Error {
    constructor(
      public status: number,
      message: string,
      public code?: string
    ) {
      super(message);
    }
  },
}));

import { meetAiBillingWorkspaceId } from '../../live-assistant/server/mira-billing';
import { miraAccountPayer } from '../../live-assistant/demo-admission';
import { admitMeetCredits } from './credit-admission';

const meetingWs = '071e0fc7-0000-4000-8000-000000000001';
const confirmed = '2026-01-01T00:00:00Z';
const staff = {
  id: 'staff',
  email: 'host@tuturuuu.com',
  email_confirmed_at: confirmed,
  identities: [{ provider: 'email', identity_data: {} }],
};
const qa = {
  ...staff,
  id: 'qa',
  email: 'qa+abcd1234-1@tuturuuu.com',
  app_metadata: {
    qa_test: true,
    qa_staff: true,
    qa_expires_at: '2999-01-01T00:00:00Z',
  },
};
const customer = { ...staff, id: 'customer', email: 'host@example.com' };

function billingWorkspace(
  actor: typeof staff & { app_metadata?: Record<string, unknown> },
  paidAccount: boolean
) {
  const payer = miraAccountPayer(actor, paidAccount);
  return payer ? meetAiBillingWorkspaceId({ ws_id: meetingWs }) : null;
}

const allowed = { allowed: true, tier: 'FREE', maxOutputTokens: 2048 };
beforeEach(() => vi.resetAllMocks());

it('bills a verified-staff host to the meeting workspace', async () => {
  const workspaceId = billingWorkspace(staff, false);
  expect(workspaceId).toBe(meetingWs);
  check.mockResolvedValue(allowed);
  await expect(
    admitMeetCredits(staff.id, 'meeting', workspaceId!)
  ).resolves.toMatchObject({ workspaceId: meetingWs });
  expect(check).toHaveBeenCalledWith(
    meetingWs,
    'google/gemini-3.5-flash-lite',
    'generate',
    { userId: staff.id }
  );
});

it('bills a paid non-staff host to the meeting workspace', () => {
  expect(billingWorkspace(customer, true)).toBe(meetingWs);
  expect(billingWorkspace(customer, false)).toBeNull();
});

it('never treats a QA account as staff, even a QA staff host', () => {
  // QA identities still pass the paid-account eligibility gate.
  expect(billingWorkspace(qa, false)).toBeNull();
  expect(billingWorkspace(qa, true)).toBe(meetingWs);
  expect(
    billingWorkspace({ ...staff, app_metadata: { qa_test: true } }, true)
  ).toBe(meetingWs);
});

it('still refuses a non-staff payer whose plan lacks the model with 402', async () => {
  check.mockResolvedValue({ allowed: false, errorCode: 'MODEL_NOT_ALLOWED' });
  await expect(
    admitMeetCredits(customer.id, 'meeting', billingWorkspace(customer, true)!)
  ).rejects.toMatchObject({
    status: 402,
    code: 'MEET_AI_MODEL_NOT_ON_PLAN',
    message: 'AI credits unavailable for the meeting workspace',
  });
});

it('names the host workspace when staff credit admission is refused', async () => {
  check.mockResolvedValue({ allowed: false, errorCode: 'MODEL_NOT_ALLOWED' });
  await expect(
    admitMeetCredits(
      staff.id,
      'meeting',
      meetAiBillingWorkspaceId({ ws_id: meetingWs })
    )
  ).rejects.toMatchObject({
    status: 402,
    message: 'AI credits unavailable for the meeting workspace',
  });
  check.mockResolvedValue({ allowed: false, errorCode: 'CREDITS_EXHAUSTED' });
  await expect(
    admitMeetCredits(
      staff.id,
      'meeting',
      meetAiBillingWorkspaceId({ ws_id: meetingWs })
    )
  ).rejects.toMatchObject({
    message: 'The meeting workspace is out of AI credits',
  });
});
