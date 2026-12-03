import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  MeetCallAccessError: class extends Error {
    constructor(
      readonly status: number,
      message: string,
      readonly code?: string
    ) {
      super(message);
    }
  },
  payer: vi.fn(),
  canAdministerCredits: vi.fn(),
  tables: {} as Record<string, { data: unknown; error: unknown }>,
  filters: [] as { table: string; method: string; args: unknown[] }[],
  tier: 'PRO' as string,
}));

vi.mock('server-only', () => ({}));
vi.mock('../../call/lib/call-access', () => ({
  MeetCallAccessError: mocks.MeetCallAccessError,
}));
vi.mock('../../live-assistant/server/meet-ai-settings', () => ({
  resolveRoomAiPayer: mocks.payer,
}));
vi.mock('../../live-assistant/server/meet-ai-credit-source', () => ({
  meetAiSourceAuthority: { canAdministerCredits: mocks.canAdministerCredits },
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => ({
    rpc: async () => ({ data: mocks.tier, error: null }),
    from: (table: string) => {
      const result = mocks.tables[table] ?? { data: null, error: null };
      const chain: Record<string, unknown> = {};
      for (const method of ['select', 'eq', 'is', 'in', 'gt', 'gte', 'limit'])
        chain[method] = (...args: unknown[]) => {
          mocks.filters.push({ table, method, args });
          return method === 'limit' ? Promise.resolve(result) : chain;
        };
      chain.maybeSingle = async () => result;
      chain.then = (resolve: (value: unknown) => unknown) => resolve(result);
      return chain;
    },
  }),
}));

import { readMeetingAiUsage } from './read-meeting-ai-usage';

const meeting = {
  id: '00000000-0000-4000-8000-000000000010',
  ws_id: '00000000-0000-4000-8000-000000000020',
  creator_id: 'host',
};

beforeEach(() => {
  vi.resetAllMocks();
  mocks.filters = [];
  mocks.tier = 'PRO';
  mocks.payer.mockResolvedValue({
    workspaceId: meeting.ws_id,
    sourceKind: 'host_workspace',
  });
  mocks.tables = {
    workspaces: {
      data: { name: 'Team', personal: false, creator_id: 'owner' },
      error: null,
    },
    workspace_meetings: {
      data: { created_at: '2026-12-03T10:00:00.000Z' },
      error: null,
    },
    workspace_ai_credit_balances: {
      data: {
        total_allocated: 1000,
        total_used: 250,
        bonus_credits: 50,
        period_end: '2027-01-01T00:00:00.000Z',
      },
      error: null,
    },
    workspace_credit_pack_purchases: {
      data: [{ tokens_granted: 500, tokens_remaining: 400 }],
      error: null,
    },
    ai_credit_transactions: {
      data: [
        { amount: -12, feature: 'chat', input_tokens: 100, output_tokens: 20 },
        {
          amount: -30,
          feature: 'voice_live',
          input_tokens: 0,
          output_tokens: 0,
        },
        { amount: -8, feature: 'chat', input_tokens: 50, output_tokens: 10 },
      ],
      error: null,
    },
  };
});

describe('readMeetingAiUsage', () => {
  it('reports the paying workspace balance and sums this meeting only', async () => {
    const result = await readMeetingAiUsage(meeting, 'host');
    expect(result).toMatchObject({
      status: 'ok',
      payer: { sourceKind: 'host_workspace', workspaceName: 'Team' },
      balance: {
        kind: 'credits',
        included: { allocated: 1050, used: 250, remaining: 800 },
        purchased: { granted: 500, remaining: 400 },
        remaining: 1200,
      },
      meeting: {
        credits: 50,
        requests: 3,
        inputTokens: 150,
        outputTokens: 30,
        truncated: false,
      },
    });
    if (result.status !== 'ok' || !result.meeting)
      throw new Error('expected ok');
    expect(result.meeting.byFeature[0]).toEqual({
      feature: 'voice_live',
      credits: 30,
      requests: 1,
    });
    const usage = mocks.filters.filter(
      (call) => call.table === 'ai_credit_transactions'
    );
    expect(usage).toContainEqual({
      table: 'ai_credit_transactions',
      method: 'eq',
      args: ['metadata->>meetingId', meeting.id],
    });
    expect(usage).toContainEqual({
      table: 'ai_credit_transactions',
      method: 'gte',
      args: ['created_at', '2026-12-03T10:00:00.000Z'],
    });
  });

  it("never shows another person's personal workspace balance or name", async () => {
    mocks.tables.workspaces = {
      data: { name: 'Host personal', personal: true, creator_id: 'host' },
      error: null,
    };
    const result = await readMeetingAiUsage(meeting, 'co-host');
    expect(result).toMatchObject({
      status: 'ok',
      payer: { workspaceName: null, personal: true },
      balance: { kind: 'personal_hidden' },
      meeting: null,
    });
    expect(
      mocks.filters.some(({ table }) => table === 'ai_credit_transactions')
    ).toBe(false);
    expect(
      mocks.filters.some(
        (call) => call.table === 'workspace_ai_credit_balances'
      )
    ).toBe(false);
  });

  it('requires billing access before reading an alternate workspace', async () => {
    mocks.payer.mockResolvedValue({
      workspaceId: 'alternate',
      sourceKind: 'workspace',
    });
    mocks.canAdministerCredits.mockResolvedValue(false);
    await expect(readMeetingAiUsage(meeting, 'host')).rejects.toMatchObject({
      status: 403,
    });
    expect(mocks.canAdministerCredits).toHaveBeenCalledWith(
      'host',
      'alternate'
    );
    expect(
      mocks.filters.some(({ table }) => table === 'ai_credit_transactions')
    ).toBe(false);
  });

  it('shows a personal workspace balance to its owner', async () => {
    mocks.tables.workspaces = {
      data: { name: 'Host personal', personal: true, creator_id: 'host' },
      error: null,
    };
    const result = await readMeetingAiUsage(meeting, 'host');
    expect(result).toMatchObject({ balance: { kind: 'credits' } });
  });

  it('never reads individual balances on a free plan', async () => {
    mocks.tier = 'FREE';
    const result = await readMeetingAiUsage(meeting, 'host');
    expect(result).toMatchObject({
      balance: { kind: 'per_person', tier: 'FREE' },
    });
    expect(
      mocks.filters.some(
        (call) => call.table === 'workspace_ai_credit_balances'
      )
    ).toBe(false);
  });

  it('reports a workspace key payer without Tuturuuu credits', async () => {
    mocks.payer.mockResolvedValue({
      workspaceId: meeting.ws_id,
      sourceKind: 'workspace_key',
    });
    const result = await readMeetingAiUsage(meeting, 'host');
    expect(result).toMatchObject({ balance: { kind: 'workspace_key' } });
  });

  it('reports a revoked credit source instead of failing', async () => {
    mocks.payer.mockRejectedValue(
      new mocks.MeetCallAccessError(402, 'revoked', 'credit_source_revoked')
    );
    await expect(readMeetingAiUsage(meeting, 'host')).resolves.toEqual({
      status: 'credit_source_revoked',
    });
  });
});
