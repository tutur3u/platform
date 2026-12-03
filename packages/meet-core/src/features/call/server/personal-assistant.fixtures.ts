import { beforeEach, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  answer: vi.fn(),
  allowsGoogleSearch: vi.fn(),
  check: vi.fn(),
  begin: vi.fn(),
  settle: vi.fn(),
  step: vi.fn(),
  price: vi.fn(),
  service: vi.fn(),
  capabilityMissing: false,
  ledger: { status: 'running', metadata: {}, billedCredits: 0 },
  claimFence: vi.fn(),
  checkpoint: vi.fn(),
  beforeLedgerRead: vi.fn(),
  app: 'meet' as 'meet' | 'parley',
}));
vi.mock('server-only', () => ({}));
vi.mock('../../../runtime', () => ({
  get MEETING_APP() {
    return mocks.app;
  },
}));
vi.mock('@tuturuuu/ai/studio/metering', () => ({
  beginAiStudioRun: mocks.begin,
  settleAiStudioRun: mocks.settle,
  recordAiStudioRunStep: mocks.step,
  calculateAiStudioUsageCost: mocks.price,
}));
vi.mock('../../meeting-ai/server/provider-transport', () => ({
  meetingProviderTransport: async () => ({}),
}));
vi.mock('../../live-assistant/server/meet-ai-credential-context', () => ({
  meetAiCredentialContext: async (key?: string) => ({
    broker: null,
    brokerPolicy: 'legacy-env',
    environmentKey: () => key ?? 'fixture',
  }),
}));
vi.mock('../../live-assistant/server/meet-ai-settings', () => ({
  resolveRoomAiPayer: async (meeting: { ws_id: string }) => ({
    workspaceId: meeting.ws_id,
    models: {},
  }),
}));
vi.mock('../../live-assistant/server/meet-ai-model-choice', () => ({
  meetAiModelCandidates: async () => [
    { id: 'google/test', providerModelId: 'gemini-3.1-flash-lite' },
  ],
}));
vi.mock('./room-service', () => ({
  personalWorkspace: vi.fn(() => {
    throw new Error('Unexpected Personal workspace lookup');
  }),
  callRoomService: mocks.service,
}));
vi.mock('./chat-model', () => ({
  getMeetChatModel: async () => ({
    id: 'google/test',
    providerModelId: 'gemini-3.1-flash-lite',
  }),
}));
vi.mock('@tuturuuu/ai/credits/check-credits', () => ({
  checkAiCredits: mocks.check,
}));
vi.mock('@tuturuuu/ai/credits/cap-output-tokens', () => ({
  capMaxOutputTokensByCredits: async () => 1024,
}));
vi.mock('@tuturuuu/ai/tools/workspace-search-policy', () => ({
  workspaceAllowsGoogleSearch: mocks.allowsGoogleSearch,
}));
vi.mock('./room-search-projects', () => ({
  readSearchWorkspaceNames: async () => ['Synthetic workspace'],
}));
vi.mock('@tuturuuu/ai/meetings/chat', () => ({ answerMeetChat: mocks.answer }));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => {
    const readLedger = async () => {
      await mocks.beforeLedgerRead();
      return {
        data:
          mocks.ledger.status === 'fenced'
            ? {
                id: 'fence',
                status: 'aborted',
                error_class: 'private_chat_unstaged',
              }
            : {
                billed_credits: mocks.ledger.billedCredits,
                id: 'run',
                reserved_credits: 60,
                ...mocks.ledger,
              },
      };
    };
    const query = {
      rpc: (name: string, args?: { p_request_id?: string }) => {
        if (
          name === 'begin_ai_studio_run' &&
          mocks.claimFence.mock.calls.some(
            ([key]) => key === args?.p_request_id
          )
        ) {
          return Promise.resolve({ data: null, error: { code: '23505' } });
        }
        return {
          abortSignal: async () =>
            mocks.capabilityMissing
              ? { data: null, error: { code: 'PGRST202' } }
              : { data: 'private-settlement-v1' },
        };
      },
      from: () => query,
      select: () => query,
      eq: () => query,
      in: () => query,
      is: () => query,
      update: (values: { metadata: Record<string, unknown> }) => {
        mocks.checkpoint(values.metadata);
        mocks.ledger.metadata = values.metadata;
        return query;
      },
      upsert: async (rows: Array<{ request_id: string }>) => {
        if (mocks.ledger.status === 'empty') {
          for (const row of rows) mocks.claimFence(row.request_id);
          mocks.ledger.status = 'fenced';
        }
        return { error: null };
      },
      maybeSingle: readLedger,
      then: async (
        resolve: (value: unknown) => void,
        reject: (reason: unknown) => void
      ) => {
        try {
          const { data } = await readLedger();
          resolve({
            data:
              mocks.ledger.status === 'fenced'
                ? mocks.claimFence.mock.calls.map(([key]) => ({
                    ...data,
                    request_id: key,
                    idempotency_key: key,
                  }))
                : [data],
          });
        } catch (error) {
          reject(error);
        }
      },
    };
    return { schema: () => query };
  },
}));
vi.mock('../lib/call-access', () => ({
  MeetCallAccessError: class extends Error {
    constructor(
      public status: number,
      message: string,
      public code?: string
    ) {
      super(message);
    }
  },
}));

import { answerPersonalMeetChat } from './personal-assistant';
import { requestPersonalMeetChat } from './personal-chat-request';
import { MeetCallAccessError } from '../lib/call-access';

export const meeting = {
  id: '1f93de4c-aa24-4567-a9f7-cadb0123b8df',
  ws_id: 'd290f1ee-6c54-4b01-90e6-d701748f0851',
};
export const requester = { userId: 'requester', meeting };

export const input = {
  question: 'Synthetic private question',
  timezone: 'UTC',
  history: [],
};
beforeEach(() => {
  vi.resetAllMocks();
  mocks.app = 'meet';
  mocks.allowsGoogleSearch.mockResolvedValue(true);
  mocks.ledger.status = 'running';
  mocks.capabilityMissing = false;
  mocks.ledger.billedCredits = 0;
  mocks.ledger.metadata = {};
  mocks.settle.mockImplementation(async ({ status, actualCredits }) => {
    mocks.ledger.status = status;
    mocks.ledger.billedCredits = actualCredits;
  });
  mocks.step.mockResolvedValue(undefined);
  mocks.answer.mockResolvedValue({
    text: 'Private reply',
    searchCount: 0,
    usage: { available: true, inputTokens: 10, outputTokens: 20 },
  });
  mocks.check.mockResolvedValue({
    allowed: true,
    remainingCredits: 100,
    maxOutputTokens: 1024,
  });
  mocks.price.mockResolvedValue({ billedCredits: 30, providerCostUsd: 0.003 });
  mocks.begin.mockResolvedValue({ runId: 'run', reservationId: 'hold' });
});
export { answerPersonalMeetChat, requestPersonalMeetChat, MeetCallAccessError };

export const f = mocks;
