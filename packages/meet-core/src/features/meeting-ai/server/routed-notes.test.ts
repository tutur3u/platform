import { beforeEach, expect, it, vi } from 'vitest';

const f = vi.hoisted(() => ({
  begin: vi.fn(),
  settle: vi.fn(),
  step: vi.fn(),
  generate: vi.fn(),
  resolve: vi.fn(),
  consent: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('../../../runtime', () => ({ MEETING_APP: 'meet' }));
vi.mock('@tuturuuu/ai/meetings/gemini', () => ({
  generateMeetArtifact: f.generate,
}));
vi.mock('@tuturuuu/ai/studio/metering', () => ({
  beginAiStudioRun: f.begin,
  settleAiStudioRun: f.settle,
  recordAiStudioRunStep: f.step,
}));
vi.mock('@tuturuuu/ai/routing', async (load) => ({
  ...(await load<typeof import('@tuturuuu/ai/routing')>()),
  resolveAiCredential: f.resolve,
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => {
    const query = {
      select: () => query,
      eq: () => query,
      single: async () => ({ data: { markup_multiplier: 2 }, error: null }),
    };
    return { from: () => query };
  },
}));
vi.mock('../../live-assistant/server/meet-ai-credential-context', () => ({
  meetAiCredentialContext: async () => ({}),
}));
vi.mock('../../live-assistant/server/meet-ai-model-choice', () => ({
  meetAiModelCandidates: async () => [model('primary'), model('fallback')],
}));
vi.mock('../../call/lib/call-access', () => ({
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
vi.mock('./provider-transport', () => ({
  meetingProviderTransport: async () => ({}),
}));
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
vi.mock('./credit-admission', () => ({
  admitMeetCredits: async (
    _user: string,
    _meeting: string,
    workspaceId: string,
    _kind: string,
    routed: { model: unknown; credential: unknown }
  ) => ({
    workspaceId,
    allowance: { tier: 'FREE', maxOutputTokens: 2048 },
    notesModel: routed.model,
    credential: routed.credential,
  }),
  meetCreditRefusal: vi.fn(),
  transcriptRefusalViewer: async () => ({}),
}));

import { MeetAiError } from './access';
import { generateRoutedMeetNotes } from './routed-notes';

function model(id: string) {
  return {
    id: `google/${id}`,
    providerModelId: id,
    inputPricePerToken: 0.0000003,
    outputPricePerToken: 0.0000025,
  };
}
const actor = {
  userId: 'host',
  meetingId: 'meeting',
  attemptId: 'notes',
  hostingWorkspaceId: 'workspace',
};
const payer = {
  workspaceId: 'payer',
  revalidate: async () => {},
} as never;
const notes = () =>
  generateRoutedMeetNotes({ transcript: 'We ship Friday.' }, actor, payer, {
    beforeProvider: f.consent,
  });
const revoked = () =>
  new MeetAiError(403, 'Mira AI consent is required', 'MEET_AI_CONSENT');

beforeEach(() => {
  vi.resetAllMocks();
  f.resolve.mockResolvedValue({
    ok: true,
    billing: 'credits',
    provider: 'google',
    source: 'platform',
    keyRef: 'platform:fixture',
    providerOptions: { apiKey: 'unused-test-placeholder' },
  });
  f.begin
    .mockResolvedValueOnce({ runId: 'first', reservationId: 'first-hold' })
    .mockResolvedValueOnce({ runId: 'second', reservationId: 'second-hold' });
  f.settle.mockResolvedValue(undefined);
  f.step.mockResolvedValue(undefined);
  f.consent.mockResolvedValue(undefined);
});

it('refuses consent revoked after admission without dispatching or charging', async () => {
  f.consent.mockRejectedValueOnce(revoked());
  await expect(notes()).rejects.toMatchObject({ code: 'MEET_AI_CONSENT' });
  expect(f.generate).not.toHaveBeenCalled();
  expect(f.begin).toHaveBeenCalledOnce();
  expect(f.settle).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      runId: 'first',
      status: 'failed',
      actualCredits: 0,
      errorClass: 'dispatch_refused',
    })
  );
});

it('stops the fallback chain when consent is revoked after the primary fails', async () => {
  f.generate.mockRejectedValueOnce(
    Object.assign(new Error('upstream unavailable'), { statusCode: 503 })
  );
  f.consent.mockResolvedValueOnce(undefined).mockRejectedValueOnce(revoked());
  await expect(notes()).rejects.toMatchObject({ code: 'MEET_AI_CONSENT' });
  expect(f.consent).toHaveBeenCalledTimes(2);
  expect(f.generate).toHaveBeenCalledOnce();
  expect(f.settle).toHaveBeenCalledTimes(2);
  expect(f.settle).toHaveBeenLastCalledWith(
    expect.objectContaining({
      runId: 'second',
      status: 'failed',
      actualCredits: 0,
      errorClass: 'dispatch_refused',
    })
  );
});

it('dispatches normally while consent holds', async () => {
  f.generate.mockResolvedValue({
    costUsd: 0.001,
    usage: { available: true, inputTokens: 100, outputTokens: 20 },
    text: 'result',
    notes: null,
  });
  await expect(notes()).resolves.toMatchObject({ text: 'result' });
  expect(f.consent).toHaveBeenCalledOnce();
  expect(f.generate).toHaveBeenCalledOnce();
  expect(f.settle).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ runId: 'first', status: 'succeeded' })
  );
});
