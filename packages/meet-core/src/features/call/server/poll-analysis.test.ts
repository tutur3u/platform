import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  room: vi.fn(),
  credits: vi.fn(),
  model: vi.fn(),
  answer: vi.fn(),
  cap: vi.fn(),
  consent: vi.fn(),
  authority: vi.fn(),
  context: vi.fn(),
  conserve: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('../../live-assistant/server/meet-ai-settings', () => ({
  resolveRoomAiPayer: async (meeting: { ws_id: string }) => ({
    workspaceId: meeting.ws_id,
    models: {},
  }),
}));
vi.mock('../../live-assistant/server/meet-ai-model-choice', () => ({
  meetAiModelCandidates: async () => [await mocks.model()],
}));
vi.mock('@opennextjs/cloudflare', () => ({
  getCloudflareContext: mocks.context,
}));
vi.mock('@tuturuuu/ai/credits/cap-output-tokens', () => ({
  capMaxOutputTokensByCredits: mocks.cap,
}));
vi.mock('@tuturuuu/ai/credits/check-credits', () => ({
  checkAiCredits: mocks.credits,
}));
vi.mock('@tuturuuu/ai/meetings/chat', () => ({ answerMeetChat: mocks.answer }));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: vi.fn(),
}));
vi.mock('../../live-assistant/server/demo-authority', () => ({
  readMiraDemoAuthority: mocks.authority,
}));
vi.mock('../../live-assistant/server/private-consent', () => ({
  requirePrivateMiraChoice: mocks.consent,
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
vi.mock('./chat-billing', () => ({
  billMeetChat: (_input: unknown, generate: () => Promise<unknown>) =>
    generate(),
}));
vi.mock('./chat-model', () => ({ getMeetChatModel: mocks.model }));
vi.mock('./poll-analysis-conserve', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('./poll-analysis-conserve')>();
  return {
    conservePollAnalysis: (
      ...args: Parameters<typeof actual.conservePollAnalysis>
    ) =>
      mocks.conserve.getMockImplementation()
        ? mocks.conserve(...args)
        : actual.conservePollAnalysis(...args),
  };
});
vi.mock('./room-service', () => ({
  callRoomService: mocks.room,
  personalWorkspace: vi.fn(),
}));

import { pollActionSchema, runPollAction } from './polls';

const pollId = '9987d372-ee63-4228-8b17-3757ca5d1ccf';
const access = {
  user: { id: 'manager' },
  meeting: { id: pollId, ws_id: '78f73d5d-acd7-4dbf-9846-427076c4688d' },
  canReadWorkspace: true,
} as Parameters<typeof runPollAction>[0];

const analyzeAction = pollActionSchema.parse({
  action: 'mira_analyze',
  pollId,
  locale: 'en',
});

const shortAnswerInput = {
  question: 'What is the main cause of photosynthesis?',
  type: 'short_answer' as const,
  status: 'active' as const,
  modelAnswer: 'Sunlight drives conversion of CO2 and water into glucose.',
  answers: [
    { id: 'r1', text: 'Sunlight converts water and CO2 into sugar.' },
    { id: 'r2', text: 'Plants absorb sunlight to make energy.' },
  ],
  answerHash: '2:abc123',
};

const originalGoogleKey = process.env.GOOGLE_GENERATIVE_AI_API_KEY;

beforeEach(() => {
  vi.resetAllMocks();
  delete process.env.GOOGLE_GENERATIVE_AI_API_KEY;
  mocks.context.mockResolvedValue({
    env: {
      MEET_AI_DISABLED: 'false',
      GOOGLE_GENERATIVE_AI_API_KEY: 'test-key',
    },
  });
  mocks.consent.mockResolvedValue({ revision: 2 });
  mocks.authority.mockResolvedValue({ allowed: true });
  mocks.model.mockResolvedValue({ id: 'google/gemini-2.5-flash' });
  mocks.credits.mockResolvedValue({
    allowed: true,
    remainingCredits: 30,
    maxOutputTokens: 8192,
  });
  mocks.cap.mockResolvedValue(8192);
});

afterEach(() => {
  if (originalGoogleKey === undefined)
    delete process.env.GOOGLE_GENERATIVE_AI_API_KEY;
  else process.env.GOOGLE_GENERATIVE_AI_API_KEY = originalGoogleKey;
});

it('analyzes a short-answer poll even when the model uses illustration nodeLabels, extra keys, overlong node labels, omitted empty arrays, or prose around the JSON fence', async () => {
  mocks.room
    .mockResolvedValueOnce(shortAnswerInput)
    .mockResolvedValueOnce({ ok: true });
  mocks.answer.mockResolvedValue({
    text: [
      'Here is the JSON analysis:',
      '```json',
      JSON.stringify({
        summary: 'Both respondents identified sunlight as the key driver.',
        clusters: [
          {
            label: 'Sunlight drives energy conversion',
            description: 'Recognized sunlight as the energy source.',
            verdict: 'Correct',
            responseIds: ['r1', 'r2'],
            count: 2,
          },
        ],
        trends: ['All answers mention sunlight.'],
        strengths: ['Core energy source understood.'],
        gaps: ['One answer omitted CO2 and water inputs.'],
        highlights: [
          {
            response_id: 'r1',
            reason: 'Accurately named sunlight, water, CO2, and sugar.',
          },
        ],
        nextSteps: ['Review the chemical inputs and outputs together.'],
        illustration: {
          title: 'Photosynthesis flow',
          kind: 'Flow',
          nodeLabels: [
            'Sunlight absorbed by chlorophyll molecules in leaves',
            'Water + CO2 converted into glucose',
          ],
        },
      }),
      '```',
    ].join('\n'),
  });

  await expect(runPollAction(access, analyzeAction)).resolves.toEqual({
    analyzed: true,
  });

  // Prompt must explicitly name the `nodes` key so the model does not guess.
  const prompt = String(mocks.answer.mock.calls[0]?.[2] ?? '');
  expect(prompt).toContain('nodes');

  expect(mocks.room.mock.calls.map(([, cmd]) => cmd.action)).toEqual([
    'poll.analysis.input',
    'poll.analysis.save',
  ]);
  const saved = mocks.room.mock.calls[1]?.[1];
  expect(saved.analysis).toMatchObject({
    summary: 'Both respondents identified sunlight as the key driver.',
    misconceptions: [],
    clusters: [
      {
        label: 'Sunlight drives energy conversion',
        verdict: 'correct',
        responseIds: ['r1', 'r2'],
      },
    ],
    highlights: [
      {
        responseId: 'r1',
        reason: 'Accurately named sunlight, water, CO2, and sugar.',
      },
    ],
    illustration: {
      title: 'Photosynthesis flow',
      kind: 'flow',
      nodes: [
        'Sunlight absorbed by chlorophyll molecul',
        'Water + CO2 converted into glucose',
      ],
    },
  });
});

it('analyzes a short-answer poll via AI_PROVIDER_BROKER when GOOGLE_GENERATIVE_AI_API_KEY is empty', async () => {
  const resolveAiProvider = vi.fn(async () => ({
    status: 'ok',
    resolution: {
      platform: { keyRef: 'platform:poll-test', state: 'active' },
    },
  }));
  const brokerFetch = vi.fn();
  mocks.context.mockResolvedValue({
    env: {
      MEET_AI_DISABLED: 'false',
      GOOGLE_GENERATIVE_AI_API_KEY: '',
      AI_PROVIDER_BROKER: { resolveAiProvider, fetch: brokerFetch },
    },
  });
  mocks.room
    .mockResolvedValueOnce(shortAnswerInput)
    .mockResolvedValueOnce({ ok: true });
  mocks.answer.mockResolvedValue({
    text: JSON.stringify({
      summary: 'Respondents understand sunlight powers photosynthesis.',
      clusters: [
        {
          label: 'Sunlight focus',
          description: 'Mentions sunlight.',
          verdict: 'correct',
          responseIds: ['r1', 'r2'],
        },
      ],
      trends: ['Sunlight mentioned by all.'],
      misconceptions: [],
      strengths: ['Identifies sunlight.'],
      gaps: [],
      highlights: [],
      nextSteps: ['Discuss glucose production.'],
      illustration: null,
    }),
  });

  await expect(runPollAction(access, analyzeAction)).resolves.toEqual({
    analyzed: true,
  });
  expect(resolveAiProvider).toHaveBeenCalledOnce();
  const provider = mocks.answer.mock.calls[0]?.[5]?.provider as
    | { apiKey?: string; fetch?: unknown }
    | undefined;
  expect(provider?.apiKey).toBe('tuturuuu-brokered');
  expect(typeof provider?.fetch).toBe('function');
  expect(mocks.room.mock.calls[1]?.[1]?.action).toBe('poll.analysis.save');
});

it('fails closed with provider_not_configured when AI_PROVIDER_BROKER is absent and GOOGLE_GENERATIVE_AI_API_KEY is empty', async () => {
  mocks.context.mockResolvedValue({
    env: {
      MEET_AI_DISABLED: 'false',
      GOOGLE_GENERATIVE_AI_API_KEY: '',
    },
  });
  mocks.room
    .mockResolvedValueOnce(shortAnswerInput)
    .mockResolvedValueOnce({ ok: true });

  await expect(runPollAction(access, analyzeAction)).rejects.toMatchObject({
    status: 503,
    code: 'provider_not_configured',
  });
  expect(mocks.answer).not.toHaveBeenCalled();
  expect(mocks.room.mock.calls.map(([, cmd]) => cmd.action)).toEqual([
    'poll.analysis.input',
    'poll.analysis.release',
  ]);
});

it('returns analyzed: false when poll.analysis.input reports an unchanged answer set', async () => {
  mocks.room.mockResolvedValueOnce({ current: true });
  await expect(runPollAction(access, analyzeAction)).resolves.toEqual({
    analyzed: false,
  });
  expect(mocks.answer).not.toHaveBeenCalled();
});

it('releases a granted lease when the room input cannot be read', async () => {
  mocks.room
    .mockResolvedValueOnce({ ...shortAnswerInput, answers: [] })
    .mockResolvedValueOnce({ ok: true });
  await expect(runPollAction(access, analyzeAction)).rejects.toMatchObject({
    status: 503,
    code: 'POLL_ANALYSIS_UNAVAILABLE',
  });
  expect(mocks.room.mock.calls.map(([, cmd]) => cmd.action)).toEqual([
    'poll.analysis.input',
    'poll.analysis.release',
  ]);
  expect(mocks.answer).not.toHaveBeenCalled();
});

it('releases the lease and raises POLL_ANALYSIS_UNAVAILABLE when model output has no usable JSON', async () => {
  mocks.room
    .mockResolvedValueOnce(shortAnswerInput)
    .mockResolvedValueOnce({ ok: true });
  mocks.answer.mockResolvedValue({ text: 'Sorry, I cannot help with that.' });

  await expect(runPollAction(access, analyzeAction)).rejects.toMatchObject({
    status: 503,
    code: 'POLL_ANALYSIS_UNAVAILABLE',
  });
  expect(mocks.room.mock.calls.map(([, cmd]) => cmd.action)).toEqual([
    'poll.analysis.input',
    'poll.analysis.release',
  ]);
});

const longAnswers = Array.from({ length: 100 }, (_, index) => ({
  id: `r${index}`,
  text: `${index} `.padEnd(700, 'x'),
}));
const sampleReply = () => ({
  text: JSON.stringify({
    summary: 'Long answers.',
    clusters: [
      {
        label: 'All',
        description: 'Every answer read',
        verdict: 'other',
        responseIds: longAnswers.map(({ id }) => id),
      },
    ],
    trends: [],
    misconceptions: [],
    strengths: [],
    gaps: [],
    highlights: [],
    nextSteps: [],
    illustration: null,
  }),
});

it('saves how many answers the model read when it reads a sample', async () => {
  mocks.room
    .mockResolvedValueOnce({
      ...shortAnswerInput,
      type: 'long_answer',
      answers: longAnswers,
      answerHash: '100:abc',
      acceptsSampledCount: true,
    })
    .mockResolvedValueOnce({ ok: true });
  mocks.answer.mockResolvedValue(sampleReply());
  await expect(runPollAction(access, analyzeAction)).resolves.toEqual({
    analyzed: true,
  });
  const saved = mocks.room.mock.calls[1]?.[1];
  // 48,000 characters hold the latest 68 answers of 700 characters.
  expect(saved).toMatchObject({ answerCount: 100, sampledCount: 68 });
  expect(saved.analysis.clusters[0].responseIds).toEqual(
    longAnswers.slice(-68).map(({ id }) => id)
  );
});

it('saves the total alone when the model read every answer', async () => {
  mocks.room
    .mockResolvedValueOnce(shortAnswerInput)
    .mockResolvedValueOnce({ ok: true });
  mocks.answer.mockResolvedValue(sampleReply());
  await runPollAction(access, analyzeAction);
  const saved = mocks.room.mock.calls[1]?.[1];
  expect(saved.answerCount).toBe(2);
  expect(saved).not.toHaveProperty('sampledCount');
});

it('saves the total alone to a room that predates the sampled count', async () => {
  mocks.room
    .mockResolvedValueOnce({
      ...shortAnswerInput,
      answers: longAnswers,
      answerHash: '100:abc',
    })
    .mockResolvedValueOnce({ ok: true });
  mocks.answer.mockResolvedValue(sampleReply());
  await expect(runPollAction(access, analyzeAction)).resolves.toEqual({
    analyzed: true,
  });
  const saves = mocks.room.mock.calls.slice(1).map(([, cmd]) => cmd);
  expect(saves).toHaveLength(1);
  expect(saves[0]).toMatchObject({
    action: 'poll.analysis.save',
    answerCount: 100,
  });
  expect(saves[0]).not.toHaveProperty('sampledCount');
});

it('hands any room refusal of a sampled save back unchanged', async () => {
  const { MeetCallAccessError } = await import('../lib/call-access');
  const refusal = new MeetCallAccessError(400, 'Invalid request');
  mocks.room
    .mockResolvedValueOnce({
      ...shortAnswerInput,
      answers: longAnswers,
      answerHash: '100:abc',
      acceptsSampledCount: true,
    })
    .mockRejectedValueOnce(refusal)
    .mockResolvedValue({ ok: true });
  mocks.answer.mockResolvedValue(sampleReply());
  await expect(runPollAction(access, analyzeAction)).rejects.toBe(refusal);
  const calls = mocks.room.mock.calls.map(([, cmd]) => cmd);
  // One save with the sampled count, never a second save without it.
  expect(calls.map(({ action }) => action)).toEqual([
    'poll.analysis.input',
    'poll.analysis.save',
    'poll.analysis.release',
  ]);
  expect(calls[1]).toHaveProperty('sampledCount', 68);
});

it('releases the lease when holding the analysis to its answers fails', async () => {
  const failure = new Error('conserve failed');
  mocks.conserve.mockImplementation(() => {
    throw failure;
  });
  mocks.room
    .mockResolvedValueOnce(shortAnswerInput)
    .mockResolvedValue({ ok: true });
  mocks.answer.mockResolvedValue(sampleReply());
  await expect(runPollAction(access, analyzeAction)).rejects.toBe(failure);
  expect(mocks.room.mock.calls.map(([, cmd]) => cmd.action)).toEqual([
    'poll.analysis.input',
    'poll.analysis.release',
  ]);
});

it('writes in the room language whatever the asking manager uses', async () => {
  mocks.room
    .mockResolvedValueOnce({ ...shortAnswerInput, language: 'vi' })
    .mockResolvedValueOnce({ ok: true });
  mocks.answer.mockResolvedValue(sampleReply());
  await expect(runPollAction(access, analyzeAction)).resolves.toEqual({
    analyzed: true,
  });
  const prompt = String(mocks.answer.mock.calls[0]?.[2] ?? '');
  expect(prompt).toContain('Write every string in Vietnamese');
  expect(prompt).not.toContain('Write every string in English');
  expect(mocks.room.mock.calls[1]?.[1]).toMatchObject({
    action: 'poll.analysis.save',
    language: 'vi',
  });
});

it('stores the asking manager language for a room without one', async () => {
  mocks.room
    .mockResolvedValueOnce({ ...shortAnswerInput, language: null })
    .mockResolvedValueOnce({ ok: true });
  mocks.answer.mockResolvedValue(sampleReply());
  await runPollAction(access, analyzeAction);
  expect(String(mocks.answer.mock.calls[0]?.[2] ?? '')).toContain(
    'Write every string in English'
  );
  expect(mocks.room.mock.calls[1]?.[1]).toHaveProperty('language', 'en');
});

it('never sends a language to a room that predates it', async () => {
  mocks.room
    .mockResolvedValueOnce(shortAnswerInput)
    .mockResolvedValueOnce({ ok: true });
  mocks.answer.mockResolvedValue(sampleReply());
  await runPollAction(access, analyzeAction);
  expect(mocks.room.mock.calls[1]?.[1]).not.toHaveProperty('language');
});
