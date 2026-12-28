import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import { mfaProofTime } from '@tuturuuu/utils/required-mfa-policy';
import { readMfaTransfer } from '@tuturuuu/utils/required-mfa-transfer';
import { beforeEach, expect, it, vi } from 'vitest';
import { generateAssuredCrossAppToken } from './generate-server';

const mocks = vi.hoisted(() => ({
  approval: vi.fn(),
  approvedFor: 'session',
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => {
    let session: unknown;
    const query: Record<string, unknown> = {
      eq: (column: string, value: unknown) => {
        if (column === 'request_metadata->>requesterSessionId') session = value;
        return query;
      },
      maybeSingle: async () =>
        session === mocks.approvedFor
          ? mocks.approval()
          : { data: null, error: null },
    };
    for (const method of ['select', 'not', 'order', 'limit'])
      query[method] = () => query;
    return { from: () => query };
  },
}));

function handoff(aal: 'aal1' | 'aal2', status = 'verified', cli = false) {
  const rpc = vi.fn(async () => ({ data: 'handoff', error: null }));
  const supabase = {
    rpc,
    auth: {
      getUser: async () => ({
        data: {
          user: {
            id: 'actor',
            app_metadata: {},
            factors: [{ factor_type: 'totp', status }],
          },
        },
        error: null,
      }),
      getClaims: async () => ({
        data: { claims: { sub: 'actor', aal, session_id: 'session' } },
        error: null,
      }),
    },
  } as unknown as TypedSupabaseClient;
  return {
    rpc,
    result: generateAssuredCrossAppToken(
      new Request('https://example.com'),
      supabase,
      cli ? 'platform' : 'finance',
      cli ? 'cli' : 'web',
      300,
      cli ? {} : undefined
    ),
  };
}

beforeEach(() => {
  vi.stubEnv('TUTURUUU_APP_COORDINATION_SECRET', 'handoff-test-secret');
  mocks.approval.mockResolvedValue({ data: null, error: null });
  mocks.approvedFor = 'session';
});

it('issues no handoff before the second step', async () => {
  const { result, rpc } = handoff('aal1');
  expect(await result).toBeNull();
  expect(rpc).not.toHaveBeenCalled();
});

it('issues one after the second step', async () => {
  expect(await handoff('aal2').result).toBe('handoff');
});

it('issues one after an approval on the phone', async () => {
  mocks.approval.mockResolvedValue({
    data: {
      approved_at: new Date(Date.now() - 5000).toISOString(),
      approval_metadata: {
        mobileMfaValidUntil: new Date(Date.now() + 60_000).toISOString(),
      },
    },
    error: null,
  });
  expect(await handoff('aal1').result).toBe('handoff');
});

it('issues one with a half-added authenticator', async () => {
  expect(await handoff('aal1', 'unverified').result).toBe('handoff');
});

it.each([
  ['the step the phone did, until the approval ends', true],
  ['no step when the approval names none', false],
])('hands over %s', async (_name, recorded) => {
  const until = Math.floor(Date.now() / 1000) + 60;
  const approvedAt = until - 65;
  const step = {
    factorId: 'factor',
    sessionId: 'phone-session',
    verifiedAt: until - 3600,
  };
  mocks.approval.mockResolvedValue({
    data: {
      approved_at: new Date(approvedAt * 1000).toISOString(),
      approval_metadata: {
        mobileMfaValidUntil: new Date(until * 1000).toISOString(),
        ...(recorded ? { requiredMfaProof: step } : {}),
      },
    },
    error: null,
  });
  const { result, rpc } = handoff('aal1');
  expect(await result).toBe('handoff');
  const [, args] = rpc.mock.calls[0] as unknown as [
    string,
    { p_session_data: Record<string, unknown> },
  ];
  const carried = readMfaTransfer(
    args.p_session_data.mfaTransfer,
    'actor',
    'finance'
  );
  if (recorded)
    expect(carried).toEqual({ ...step, approvedAt, expiresAt: until });
  else expect(args.p_session_data).not.toHaveProperty('mfaTransfer');
});

it('times a CLI login by the approval given to this browser session', async () => {
  const now = Math.floor(Date.now() / 1000);
  const step = {
    factorId: 'factor',
    sessionId: 'phone-session',
    verifiedAt: now - 3 * 3600,
  };
  mocks.approval.mockResolvedValue({
    data: {
      approved_at: new Date((now - 30) * 1000).toISOString(),
      approval_metadata: {
        mobileMfaValidUntil: new Date((now + 3600) * 1000).toISOString(),
        requiredMfaProof: step,
      },
    },
    error: null,
  });
  const { result, rpc } = handoff('aal1', 'verified', true);
  expect(await result).toBe('handoff');
  const [, args] = rpc.mock.calls[0] as unknown as [
    string,
    { p_session_data: Record<string, unknown> },
  ];
  const carried = readMfaTransfer(
    args.p_session_data.mfaTransfer,
    'actor',
    'platform'
  );
  expect(carried).toEqual({
    ...step,
    approvedAt: now - 30,
    expiresAt: now + 3600,
  });
  expect(carried && mfaProofTime(carried)).toBe(now - 30);

  mocks.approvedFor = 'another-session';
  const other = handoff('aal1', 'verified', true);
  expect(await other.result).toBeNull();
  expect(other.rpc).not.toHaveBeenCalled();
});
