import { beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  enforce: vi.fn(),
  generate: vi.fn(),
  payer: vi.fn(),
  sources: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('@opennextjs/cloudflare', () => ({ getCloudflareContext: vi.fn() }));
vi.mock('@tuturuuu/satellite/auth', () => ({}));
vi.mock('@tuturuuu/supabase/next/server', () => ({}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({}));
vi.mock('./usage-limit', () => ({ enforceMeetAiUsage: mocks.enforce }));
vi.mock('./routed-notes', () => ({
  generateRoutedMeetNotes: mocks.generate,
}));
vi.mock('./transcript-authority', () => ({
  requireMeetTranscriptPayer: mocks.payer,
}));
vi.mock('./transcript-roster', async (original) => ({
  ...(await original<typeof import('./transcript-roster')>()),
  readTranscriptRoster: async () => new Map(),
}));
vi.mock('./transcript-fence', () => ({
  consentRequired: () =>
    Object.assign(new Error('MEET_TRANSCRIPT_CONSENT_REQUIRED'), {
      status: 409,
      code: 'MEET_TRANSCRIPT_CONSENT_REQUIRED',
    }),
  requireMeetNotesSources: mocks.sources,
}));

import { draftMeetAiNotes } from './draft-notes';

const id = '00000000-0000-4000-8000-000000000001';
const notes = {
  incomplete: false,
  summary: 'Agreed on the launch date.',
  decisions: ['Launch Friday'],
  actionItems: [],
  openQuestions: [],
};
/** A saved chunk spoken by the host's own account. */
const chunk = (sequence: number, transcript: string | null) => ({
  id: `c${sequence}`,
  sequence,
  start_seconds: sequence * 10,
  status: 'completed',
  transcript,
  usage: {
    speaker: { accountId: id, displayName: 'Host', kind: 'microphone' },
  },
});

function db(session: unknown, chunks: unknown[]) {
  const results = [
    { data: session, error: null },
    { data: chunks, error: null },
  ];
  const filters: Array<[string, unknown]> = [];
  const from = vi.fn(() => {
    const result = results.shift();
    const chain: Record<string, unknown> = {};
    for (const key of ['select', 'order', 'range']) chain[key] = () => chain;
    chain.eq = (column: string, value: unknown) => {
      filters.push([column, value]);
      return chain;
    };
    chain.maybeSingle = () => Promise.resolve(result);
    chain.then = (resolve: (value: unknown) => void) =>
      Promise.resolve(result).then(resolve);
    return chain;
  });
  return { client: { from } as never, filters };
}
const requireAiConsent = async () => {};
const draft = (client: never) =>
  draftMeetAiNotes({
    db: client,
    meetingId: id,
    wsId: id,
    userId: id,
    sessionId: id,
    meetingStartedAt: '2026-11-23T00:00:00Z',
    timezone: 'Asia/Ho_Chi_Minh',
    requireAiConsent,
  });

beforeEach(() => {
  vi.resetAllMocks();
  mocks.payer.mockResolvedValue({
    payer: 'tuturuuu',
    billing: { workspaceId: 'root', models: {} },
  });
});

it('drafts live notes from completed speech, billed once per covered transcript', async () => {
  const { client, filters } = db({ id, ended_at: null }, [
    chunk(0, 'Hello team'),
    chunk(1, 'Launch is Friday'),
  ]);
  mocks.generate.mockResolvedValue({ notes });
  const result = await draft(client);
  expect(result).toMatchObject({
    sessionId: id,
    basedOnChunks: 2,
    notes: { summary: notes.summary, incomplete: true },
  });
  expect(filters).toContainEqual(['user_id', id]);
  expect(filters).toContainEqual(['status', 'completed']);
  expect(mocks.enforce).toHaveBeenCalledWith(
    expect.objectContaining({ kind: 'notes', workspaceId: id })
  );
  expect(mocks.generate).toHaveBeenCalledWith(
    expect.objectContaining({ timezone: 'Asia/Ho_Chi_Minh' }),
    {
      userId: id,
      meetingId: id,
      attemptId: `${id}:draft:2`,
      hostingWorkspaceId: id,
    },
    { workspaceId: 'root', models: {} },
    { beforeProvider: expect.any(Function) }
  );
});

const alice = '00000000-0000-4000-8000-0000000000a1';
const bob = '00000000-0000-4000-8000-0000000000b2';
const spoken = (sequence: number, accountId: string) => ({
  ...chunk(sequence, `${accountId} spoke`),
  usage: {
    speaker: { accountId, displayName: 'Person', kind: 'microphone' },
  },
});

it('asks the room about every attributed source before work and at dispatch', async () => {
  const { client } = db({ id, ended_at: null }, [
    spoken(0, alice),
    spoken(1, bob),
    spoken(2, alice),
  ]);
  let dispatched = false;
  mocks.generate.mockImplementation(
    async (_input, _run, _billing, { beforeProvider }) => {
      await beforeProvider();
      dispatched = true;
      return { notes };
    }
  );
  await draft(client);
  expect(dispatched).toBe(true);
  expect(mocks.sources).toHaveBeenCalledTimes(2);
  for (const [input] of mocks.sources.mock.calls)
    expect(input).toEqual({
      meetingId: id,
      actorId: id,
      sourceAccountIds: [alice, bob],
    });
  expect(mocks.sources.mock.invocationCallOrder[0]).toBeLessThan(
    mocks.enforce.mock.invocationCallOrder[0] ?? -1
  );
});

it('sends nothing once a source no longer holds a current choice', async () => {
  const { client } = db({ id, ended_at: null }, [spoken(0, bob)]);
  mocks.sources.mockRejectedValue(
    Object.assign(new Error('consent'), {
      status: 409,
      code: 'MEET_TRANSCRIPT_CONSENT_REQUIRED',
    })
  );
  await expect(draft(client)).rejects.toMatchObject({ status: 409 });
  expect(mocks.enforce).not.toHaveBeenCalled();
  expect(mocks.generate).not.toHaveBeenCalled();

  // An opt-out between the check and the provider stops the dispatch.
  mocks.sources.mockReset();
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
  const again = db({ id, ended_at: null }, [spoken(0, bob)]);
  await expect(draft(again.client)).rejects.toMatchObject({ status: 409 });
  expect(provider).not.toHaveBeenCalled();
});

it('refuses a draft whose speech has no checkable speaker', async () => {
  const { client } = db({ id, ended_at: null }, [
    { ...chunk(0, 'mixed room words'), usage: null },
    {
      ...chunk(1, 'selector words'),
      usage: { speaker: { selector: alice, kind: 'shared_audio' } },
    },
  ]);
  await expect(draft(client)).rejects.toMatchObject({
    status: 409,
    code: 'MEET_TRANSCRIPT_CONSENT_REQUIRED',
  });
  expect(mocks.sources).not.toHaveBeenCalled();
  expect(mocks.enforce).not.toHaveBeenCalled();
  expect(mocks.generate).not.toHaveBeenCalled();
});

it('spends nothing when no saved speech exists yet', async () => {
  const { client } = db({ id, ended_at: null }, [chunk(0, '  ')]);
  expect(await draft(client)).toEqual({
    sessionId: id,
    basedOnChunks: 1,
    notes: null,
  });
  expect(mocks.enforce).not.toHaveBeenCalled();
  expect(mocks.generate).not.toHaveBeenCalled();
});

it('refuses an ended or foreign session before any paid work', async () => {
  for (const session of [{ id, ended_at: '2026-11-23T01:00:00Z' }, null]) {
    const { client } = db(session, [chunk(0, 'Hi')]);
    await expect(draft(client)).rejects.toMatchObject({
      status: session ? 409 : 404,
    });
  }
  expect(mocks.enforce).not.toHaveBeenCalled();
  expect(mocks.generate).not.toHaveBeenCalled();
});

it('reports a repeated draft of the same transcript as up to date', async () => {
  const { client } = db({ id, ended_at: null }, [chunk(0, 'Hi')]);
  mocks.generate.mockRejectedValue(
    Object.assign(new Error('already running'), { status: 409 })
  );
  await expect(draft(client)).rejects.toMatchObject({
    status: 409,
    message: 'Live notes are already up to date',
  });
});

it('refuses a free host before credits or the provider', async () => {
  const { client } = db({ id, ended_at: null }, [chunk(0, 'Hi')]);
  mocks.payer.mockRejectedValue(
    Object.assign(new Error('plan'), {
      status: 403,
      code: 'MEET_AI_ACCOUNT_UNAVAILABLE',
    })
  );
  await expect(draft(client)).rejects.toMatchObject({ status: 403 });
  expect(mocks.generate).not.toHaveBeenCalled();
});
