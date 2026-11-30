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

vi.mock('./provider-transport', () => ({
  meetingProviderTransport: async () => ({}),
}));

import { MeetAiGenerationError } from '@tuturuuu/ai/meetings/failure';
import { AiStudioError } from '@tuturuuu/ai/studio/errors';
import { beforeEach, expect, it, vi } from 'vitest';

const f = vi.hoisted(() => ({
  check: vi.fn(),
  begin: vi.fn(),
  settle: vi.fn(),
  step: vi.fn(),
  generate: vi.fn(),
  allocation: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('@tuturuuu/ai/credits/check-credits', () => ({
  checkAiCredits: f.check,
}));
vi.mock('../../call/server/chat-model', () => ({
  getMeetChatModel: async () => ({
    id: 'google/gemini-3.5-flash-lite',
    providerModelId: 'gemini-3.5-flash-lite',
    inputPricePerToken: 0.0000003,
    outputPricePerToken: 0.0000025,
  }),
}));
vi.mock('@tuturuuu/ai/meetings/gemini', () => ({
  generateMeetArtifact: f.generate,
}));
vi.mock('@tuturuuu/ai/studio/metering', () => ({
  beginAiStudioRun: f.begin,
  settleAiStudioRun: f.settle,
  recordAiStudioRunStep: f.step,
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => {
    const query = {
      select: () => query,
      eq: () => query,
      single: f.allocation,
      maybeSingle: async () => ({
        data: { ws_id: 'd290f1ee-6c54-4b01-90e6-d701748f0851' },
        error: null,
      }),
    };
    return { from: () => query };
  },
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

import { generateBilledMeetArtifact } from './artifact-billing';

const actor = { userId: 'actor', meetingId: 'meeting', attemptId: 'attempt' };
beforeEach(() => {
  vi.resetAllMocks();
  f.check.mockResolvedValue({
    allowed: true,
    tier: 'FREE',
    maxOutputTokens: 2048,
  });
  f.allocation.mockResolvedValue({
    data: { markup_multiplier: 2 },
    error: null,
  });
  f.begin.mockResolvedValue({ runId: 'run', reservationId: 'reservation' });
  f.settle.mockResolvedValue(undefined);
  f.step.mockResolvedValue(undefined);
  f.generate.mockResolvedValue({
    costUsd: 0.001,
    usage: { available: true, inputTokens: 100, outputTokens: 20 },
    text: 'result',
  });
});
it('blocks the provider before reserving when credits are denied', async () => {
  f.check.mockResolvedValue({ allowed: false });
  await expect(
    generateBilledMeetArtifact({ transcript: 'hello' }, actor)
  ).rejects.toThrow('AI credits unavailable for the meeting workspace');
  expect(f.generate).not.toHaveBeenCalled();
  expect(f.begin).not.toHaveBeenCalled();
});
it('settles actual provider cost with plan markup in AI Hub without private content', async () => {
  await generateBilledMeetArtifact(
    { transcript: 'private conversation' },
    actor
  );
  expect(f.begin).toHaveBeenCalledWith(
    expect.objectContaining({
      workspaceId: 'd290f1ee-6c54-4b01-90e6-d701748f0851',
      actorId: 'actor',
      rejectExisting: true,
    })
  );
  expect(f.generate).toHaveBeenCalledWith(
    { transcript: 'private conversation' },
    {
      maxOutputTokens: 2048,
      notesModel: {
        name: 'gemini-3.5-flash-lite',
        pricing: { audio: 0.3, output: 2.5, text: 0.3 },
      },
      provider: { fetch: expect.any(Function) },
    }
  );
  expect(f.settle).toHaveBeenCalledWith(
    expect.objectContaining({
      runId: 'run',
      actualCredits: 20,
      providerCostUsd: 0.001,
      inputTokens: 100,
      outputTokens: 20,
    })
  );
  expect(JSON.stringify(f.begin.mock.calls)).not.toContain(
    'private conversation'
  );
  expect(JSON.stringify(f.settle.mock.calls)).not.toContain(
    'private conversation'
  );
});
it('settles the reservation when the provider may have accepted the request', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(null, { status: 502 }))
  );
  f.generate.mockImplementation(async (_input, { provider }) => {
    const response = await provider.fetch('https://provider.example');
    throw new MeetAiGenerationError(
      'provider_rejected_request',
      response.status
    );
  });
  try {
    await expect(
      generateBilledMeetArtifact({ transcript: 'hello' }, actor)
    ).rejects.toBeInstanceOf(MeetAiGenerationError);
    expect(f.settle).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        status: 'failed',
        actualCredits: f.begin.mock.calls[0]?.[0].reservedCredits,
        metadata: expect.objectContaining({ usage_source: 'unpriced_partial' }),
      })
    );
  } finally {
    vi.unstubAllGlobals();
  }
});

it('keeps the reservation when a successful notes response fails schema validation', async () => {
  const { generateMeetArtifact } = await vi.importActual<
    typeof import('@tuturuuu/ai/meetings/gemini')
  >('@tuturuuu/ai/meetings/gemini');
  const upstream = vi.fn(async () =>
    Response.json({
      candidates: [
        {
          content: { role: 'model', parts: [{ text: '{}' }] },
          finishReason: 'STOP',
        },
      ],
    })
  );
  f.generate.mockImplementation(generateMeetArtifact);
  vi.stubEnv('GOOGLE_GENERATIVE_AI_API_KEY', 'fixture');
  vi.stubGlobal('fetch', upstream);
  try {
    await expect(
      generateBilledMeetArtifact({ transcript: 'hello' }, actor)
    ).rejects.toBeInstanceOf(MeetAiGenerationError);
    expect(upstream).toHaveBeenCalledOnce();
    expect(f.settle).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        status: 'failed',
        actualCredits: f.begin.mock.calls[0]?.[0].reservedCredits,
        metadata: expect.objectContaining({ usage_source: 'unpriced_partial' }),
      })
    );
  } finally {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  }
});

it('retries settlement with the same run without repeating the provider', async () => {
  f.settle
    .mockRejectedValueOnce(new Error('transport'))
    .mockResolvedValue(undefined);
  await generateBilledMeetArtifact({ audio: new Uint8Array(100) }, actor);
  expect(f.generate).toHaveBeenCalledOnce();
  expect(f.settle).toHaveBeenCalledTimes(2);
  expect(f.settle.mock.calls.map(([call]) => call.runId)).toEqual([
    'run',
    'run',
  ]);
});
it('does not return unmetered output or manufacture costs when provider accounting is absent', async () => {
  f.generate.mockResolvedValue({ costUsd: null, usage: { available: false } });
  await expect(
    generateBilledMeetArtifact({ transcript: 'hello' }, actor)
  ).rejects.toThrow('AI usage accounting unavailable');
  expect(f.settle).not.toHaveBeenCalled();
});
it('does not execute again when AI Hub rejects an existing attempt', async () => {
  f.begin.mockRejectedValue(new Error('already running'));
  await expect(
    generateBilledMeetArtifact({ transcript: 'hello' }, actor)
  ).rejects.toThrow('already running');
  expect(f.generate).not.toHaveBeenCalled();
});

it.each([
  ['insufficient_credits', 402, 402, 'MEET_AI_CREDITS_EXHAUSTED'],
  ['model_not_found', 404, 503, 'MEET_AI_MODEL_UNAVAILABLE'],
] as const)(
  'classifies a reservation refusal of %s',
  async (code, status, meetStatus, meetCode) => {
    f.begin.mockRejectedValue(
      new AiStudioError('AI Studio refusal', { code, status })
    );

    await expect(
      generateBilledMeetArtifact(
        { audioSegments: [new Uint8Array(100)] },
        actor
      )
    ).rejects.toMatchObject({
      status: meetStatus,
      code: meetCode,
    });
    expect(f.generate).not.toHaveBeenCalled();
    expect(f.settle).not.toHaveBeenCalled();
  }
);

it('keeps the classified provider refusal when releasing its reservation also fails', async () => {
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  try {
    const failure = new MeetAiGenerationError('network_error');
    f.generate.mockRejectedValue(failure);
    f.settle.mockRejectedValue(new Error('AI usage could not be settled.'));

    await expect(
      generateBilledMeetArtifact(
        { audioSegments: [new Uint8Array(100)] },
        actor
      )
    ).rejects.toMatchObject({
      code: 'model_unavailable',
      status: 503,
    });
    expect(f.settle).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        runId: 'run',
        status: 'failed',
        actualCredits: 0,
      })
    );
    expect(log).toHaveBeenCalledWith(
      'Meeting AI failure settlement failed',
      expect.objectContaining({ message: 'AI usage could not be settled.' })
    );
  } finally {
    log.mockRestore();
  }
});
