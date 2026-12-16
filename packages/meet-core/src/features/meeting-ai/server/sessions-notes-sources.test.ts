import { beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  access: vi.fn(),
  generate: vi.fn(),
  sources: vi.fn(),
}));
vi.mock('@opennextjs/cloudflare', () => ({ getCloudflareContext: vi.fn() }));
vi.mock('server-only', () => ({}));
vi.mock('./transcript-roster', async (original) => ({
  ...(await original<typeof import('./transcript-roster')>()),
  readTranscriptRoster: async () => new Map(),
}));
vi.mock('./transcript-authority', () => ({
  requireMeetTranscriptPayer: async () => ({
    billing: { workspaceId: 'payer', models: {} },
  }),
}));
vi.mock('./transcript-fence', () => ({
  consentRequired: () =>
    Object.assign(new Error('MEET_TRANSCRIPT_CONSENT_REQUIRED'), {
      status: 409,
      code: 'MEET_TRANSCRIPT_CONSENT_REQUIRED',
    }),
  requireMeetTranscriptFence: async () => {},
  recordMeetTranscriptSession: async () => {},
  requireMeetNotesSources: mocks.sources,
}));
vi.mock('./usage-limit', () => ({ enforceMeetAiUsage: async () => {} }));
vi.mock('@tuturuuu/satellite/auth', () => ({}));
vi.mock('@tuturuuu/supabase/next/server', () => ({}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({}));
vi.mock('./routed-notes', () => ({ generateRoutedMeetNotes: mocks.generate }));
vi.mock('@tuturuuu/ai/meetings/gemini', () => ({
  meetNotesSchema: { parse: (value: unknown) => value },
}));
vi.mock('./access', async (original) => ({
  ...(await original<object>()),
  meetAiAccess: mocks.access,
}));

import { changeMeetAi } from './sessions';
import { finishSessionRequest } from './sessions-test-fixtures';

const id = '00000000-0000-4000-8000-000000000001';
const alice = '00000000-0000-4000-8000-0000000000a1';
const bob = '00000000-0000-4000-8000-0000000000b2';
const params = { params: Promise.resolve({ wsId: id, meetingId: id }) };
const spoken = (sequence: number, accountId: string) => ({
  status: 'completed',
  start_seconds: sequence,
  sequence,
  transcript: `${accountId} spoke`,
  usage: {
    speaker: { accountId, displayName: 'Person', kind: 'microphone' },
  },
});
const chunks = [spoken(0, alice), spoken(1, bob), spoken(2, alice)];

/** Answers each query in order; records session writes. */
function dbWith(results: unknown[]) {
  const writes: unknown[] = [];
  const from = vi.fn(() => {
    const result = { data: results.shift() ?? null, error: null };
    const chain: Record<string, unknown> = {};
    for (const key of ['select', 'eq', 'in', 'is', 'order', 'range'])
      chain[key] = () => chain;
    chain.update = (value: unknown) => {
      writes.push(value);
      return chain;
    };
    chain.maybeSingle = () => Promise.resolve(result);
    chain.single = () => Promise.resolve(result);
    chain.then = (resolve: (value: unknown) => void) =>
      Promise.resolve(result).then(resolve);
    return chain;
  });
  mocks.access.mockResolvedValue({
    db: { from },
    meetingId: id,
    wsId: id,
    user: { id },
    canManage: true,
    checkAvailability: async () => {},
  });
  return writes;
}
const finish = () =>
  changeMeetAi(finishSessionRequest(id, { expectedChunks: 3 }), params);
const session = {
  id,
  notes_status: 'pending',
  notes: null,
  notes_unpriced_attempts: 0,
  ended_at: null,
};

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv('GOOGLE_GENERATIVE_AI_API_KEY', 'test-only');
});

it('asks the room about every attributed source before the claim and at dispatch', async () => {
  dbWith([session, null, chunks, { id }, { id }]);
  const provider = vi.fn();
  mocks.generate.mockImplementation(
    async (_input, _run, _billing, { beforeProvider }) => {
      await beforeProvider();
      provider();
      return { notes: null, usage: null, costUsd: 0 };
    }
  );
  expect(await finish()).toEqual({ sessionId: id });
  expect(provider).toHaveBeenCalledOnce();
  expect(mocks.sources).toHaveBeenCalledTimes(2);
  for (const [input] of mocks.sources.mock.calls)
    expect(input).toEqual({
      meetingId: id,
      actorId: id,
      sourceAccountIds: [alice, bob],
    });
});

it('claims nothing and sends nothing when a source is not current', async () => {
  const writes = dbWith([session, null, chunks, { id }, { id }]);
  mocks.sources.mockRejectedValue(
    Object.assign(new Error('consent'), {
      status: 409,
      code: 'MEET_TRANSCRIPT_CONSENT_REQUIRED',
    })
  );
  await expect(finish()).rejects.toMatchObject({ status: 409 });
  expect(mocks.generate).not.toHaveBeenCalled();
  expect(writes).not.toContainEqual(
    expect.objectContaining({ notes_status: 'processing' })
  );
});

it('stops the dispatch when a source opts out after the claim', async () => {
  const writes = dbWith([session, null, chunks, { id }, { id }]);
  mocks.sources
    .mockResolvedValueOnce(undefined)
    .mockRejectedValueOnce(
      Object.assign(new Error('consent'), { status: 409 })
    );
  const provider = vi.fn();
  mocks.generate.mockImplementation(
    async (_input, _run, _billing, { beforeProvider }) => {
      await beforeProvider();
      provider();
    }
  );
  await expect(finish()).rejects.toMatchObject({ status: 409 });
  expect(provider).not.toHaveBeenCalled();
  expect(writes.at(-1)).toMatchObject({ notes_status: 'failed' });
});

const selectorOnly = (sequence: number) => ({
  status: 'completed',
  start_seconds: sequence,
  sequence,
  transcript: 'selector words',
  usage: {
    segments: [
      {
        speaker: { selector: bob, kind: 'shared_audio' },
        kind: 'shared_audio',
        startSeconds: sequence,
        transcript: 'selector words',
      },
      {
        speaker: { accountId: alice, displayName: 'A', kind: 'microphone' },
        kind: 'microphone',
        startSeconds: sequence,
        transcript: 'alice segment words',
      },
    ],
  },
});
const unattributed = (sequence: number) => ({
  status: 'completed',
  start_seconds: sequence,
  sequence,
  transcript: 'mixed room words',
  usage: {},
});
const sentTranscript = () =>
  (mocks.generate.mock.calls[0]![0] as { transcript: string }).transcript;
const runs = () =>
  mocks.generate.mockImplementation(
    async (_input, _run, _billing, { beforeProvider }) => {
      await beforeProvider();
      return { notes: null, usage: null, costUsd: 0 };
    }
  );

it('leaves selector-only speech out of the prompt and the room check', async () => {
  dbWith([
    session,
    null,
    [spoken(0, alice), selectorOnly(1), spoken(2, alice)],
    { id },
    { id },
  ]);
  runs();
  expect(await finish()).toEqual({ sessionId: id });
  expect(sentTranscript()).toContain('alice segment words');
  expect(sentTranscript()).not.toContain('selector words');
  expect(sentTranscript()).toContain('speaker could not be confirmed');
  for (const [input] of mocks.sources.mock.calls)
    expect(input.sourceAccountIds).toEqual([alice]);
});

it('leaves mixed speech with no speaker out of the prompt', async () => {
  dbWith([
    session,
    null,
    [spoken(0, alice), unattributed(1), spoken(2, alice)],
    { id },
    { id },
  ]);
  runs();
  expect(await finish()).toEqual({ sessionId: id });
  expect(sentTranscript()).toContain(`${alice} spoke`);
  expect(sentTranscript()).not.toContain('mixed room words');
  for (const [input] of mocks.sources.mock.calls)
    expect(input.sourceAccountIds).toEqual([alice]);
});

it('refuses a run whose speech has no checkable speaker', async () => {
  const writes = dbWith([
    session,
    null,
    [unattributed(0), unattributed(1), unattributed(2)],
    { id },
    { id },
  ]);
  runs();
  await expect(finish()).rejects.toMatchObject({
    status: 409,
    code: 'MEET_TRANSCRIPT_CONSENT_REQUIRED',
  });
  expect(mocks.generate).not.toHaveBeenCalled();
  expect(writes).not.toContainEqual(
    expect.objectContaining({ notes_status: 'processing' })
  );
});
