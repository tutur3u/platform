import { createHmac } from 'node:crypto';
import type { UpskiiNativeAction } from '@tuturuuu/internal-api/upskii-native';
import type {
  MeetCallRouteAccess,
  SignedInMeetCallAccess,
} from '@tuturuuu/meet-core/features/call/server/room-service';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runUpskiiNative, upskiiNativeConfig } from './native-meet';

const deps = vi.hoisted(() => ({
  room: vi.fn(),
  findLink: vi.fn(),
  canLink: vi.fn(),
  provider: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('@tuturuuu/meet-core/features/call/lib/call-access', () => ({
  MeetCallAccessError: class extends Error {
    constructor(
      public status: number,
      message: string
    ) {
      super(message);
    }
  },
}));
vi.mock('@tuturuuu/meet-core/features/call/server/room-service', () => ({
  callRoomService: deps.room,
}));
vi.mock('./link-store', () => ({
  createExternalAccountLinkStore: () => ({ findActiveByUser: deps.findLink }),
}));
vi.mock('./access', () => ({ canUserLinkUpskii: deps.canLink }));

const userId = crypto.randomUUID();
const hostId = crypto.randomUUID();
const meetingId = crypto.randomUUID();
const presentationKey = crypto.randomUUID();
const secret = 'q'.repeat(43);
const actorLink = {
  id: crypto.randomUUID(),
  user_id: userId,
  external_email: 'private@example.com',
  external_subject: 'learner-1',
  scopes: ['upskii:assessments:read', 'upskii:meet:join', 'upskii:meet:submit'],
};
const hostLink = {
  id: crypto.randomUUID(),
  user_id: hostId,
  external_subject: 'teacher-1',
  scopes: ['upskii:assessments:read'],
};
const ctx = {
  itemId: 'assessment-1',
  kind: 'assessment',
  canReview: false,
  presenterAccountId: hostId,
};
const run = (
  operation: UpskiiNativeAction,
  signal = new AbortController().signal,
  live?: true
) =>
  runUpskiiNative({
    access: {
      user: { id: userId },
      meeting: { id: meetingId },
    } as SignedInMeetCallAccess,
    admin: {} as Parameters<typeof runUpskiiNative>[0]['admin'],
    operation,
    live,
    presentationKey,
    secret,
    signal,
  });

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal('fetch', deps.provider);
  deps.canLink.mockResolvedValue(true);
  deps.findLink.mockImplementation((id: string) =>
    id === userId ? actorLink : hostLink
  );
  deps.room.mockResolvedValue(ctx);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('native Upskii Meet gateway', () => {
  it('keeps access off unless both the explicit flag and a valid signing key exist', () => {
    vi.stubEnv('MEET_UPSKII_NATIVE_ENABLED', 'false');
    vi.stubEnv('UPSKII_MEET_NATIVE_SECRET', secret);
    expect(upskiiNativeConfig()).toBeNull();
    vi.stubEnv('MEET_UPSKII_NATIVE_ENABLED', 'true');
    vi.stubEnv('UPSKII_MEET_NATIVE_SECRET', 'short');
    expect(upskiiNativeConfig()).toBeNull();
  });

  it('fails closed before contacting Upskii when room admission or the link fails', async () => {
    const refusal = new Error('lobby');
    deps.room.mockRejectedValueOnce(refusal);
    await expect(run({ action: 'state' })).rejects.toBe(refusal);
    expect(deps.findLink).not.toHaveBeenCalled();
    deps.findLink.mockResolvedValueOnce(null);
    expect(await run({ action: 'state' })).toMatchObject({
      content: { kind: 'link_required' },
    });
    expect(deps.provider).not.toHaveBeenCalled();
  });

  it('requires the actor item grant and the exact mutation grant', async () => {
    deps.findLink.mockResolvedValueOnce({
      ...actorLink,
      scopes: ['upskii:lessons:read'],
    });
    expect(await run({ action: 'state' })).toMatchObject({
      content: { kind: 'unavailable' },
    });
    deps.findLink.mockResolvedValueOnce({
      ...actorLink,
      scopes: ['upskii:assessments:read'],
    });
    await expect(run({ action: 'join' })).rejects.toMatchObject({
      status: 403,
    });
    await expect(run({ action: 'start' })).rejects.toMatchObject({
      status: 403,
    });
    await expect(
      run({ action: 'approve', requestId: 'r1' })
    ).rejects.toMatchObject({ status: 403 });
    expect(deps.provider).not.toHaveBeenCalled();
  });

  it.each([
    'actor',
    'presenter',
    'scope',
    'actor eligibility',
    'presenter eligibility',
    'room',
    'abort',
  ])(
    'withholds protected fields when the %s changes during provider execution',
    async (change) => {
      const controller = new AbortController();
      deps.provider.mockImplementationOnce(async () => {
        if (change === 'actor') deps.findLink.mockResolvedValueOnce(null);
        if (change === 'presenter')
          deps.findLink
            .mockResolvedValueOnce(actorLink)
            .mockResolvedValueOnce(null);
        if (change === 'scope')
          deps.findLink.mockResolvedValueOnce({ ...actorLink, scopes: [] });
        if (
          change === 'actor eligibility' ||
          change === 'presenter eligibility'
        ) {
          const revoked = change === 'actor eligibility' ? userId : hostId;
          deps.canLink.mockImplementation((_admin, user) => user !== revoked);
        }
        if (change === 'room')
          deps.room.mockRejectedValueOnce(new Error('room ended'));
        if (change === 'abort') controller.abort();
        return Response.json({
          content: {
            kind: 'lesson',
            sections: [{ title: 'Private', markdown: 'Hidden' }],
          },
          requests: [{ id: 'private', displayName: 'Private name' }],
        });
      });
      expect(await run({ action: 'state' }, controller.signal)).toEqual({
        content: { kind: 'unavailable' },
        requests: [],
      });
    }
  );

  it('keeps only a non-sensitive receipt for a confirmed submit after access ends', async () => {
    deps.provider.mockImplementationOnce(async () => {
      deps.room.mockRejectedValueOnce(new Error('room ended'));
      return Response.json({
        content: {
          kind: 'assessment',
          attempt: { status: 'submitted', id: 'a1', score: 1, maxScore: 2 },
        },
        requests: [{ id: 'private', displayName: 'Private name' }],
      });
    });
    expect(
      await run({ action: 'submit', attemptId: 'a1', answers: [] })
    ).toEqual({
      content: { kind: 'submission_received' },
      requests: [],
    });
  });

  it('uses the provider membership decision and sends the host signal after a pending request', async () => {
    deps.provider.mockResolvedValueOnce(
      Response.json({ content: { kind: 'not_member' } })
    );
    deps.provider.mockResolvedValueOnce(
      Response.json({ content: { kind: 'pending' } })
    );
    expect((await run({ action: 'state' })).content.kind).toBe('not_member');
    expect((await run({ action: 'join' })).content.kind).toBe('pending');
    expect(deps.room).toHaveBeenCalledWith(expect.anything(), {
      action: 'upskii.native.notify',
      presentationKey,
    });
  });

  it('forwards the exact submission once and returns Upskii’s own receipt', async () => {
    deps.provider.mockResolvedValueOnce(
      Response.json({
        content: {
          kind: 'assessment',
          attempt: {
            status: 'submitted',
            id: 'attempt-1',
            score: null,
            maxScore: null,
          },
        },
        requests: [{ id: 'private', displayName: 'Private name' }],
        approvedAccountId: hostId,
      })
    );
    const operation = {
      action: 'submit',
      attemptId: 'attempt-1',
      answers: [{ questionId: 'question-1', value: 'choice-2' }],
    } satisfies UpskiiNativeAction;
    expect(await run(operation)).toEqual({
      content: {
        kind: 'assessment',
        attempt: {
          status: 'submitted',
          id: 'attempt-1',
          score: null,
          maxScore: null,
        },
      },
      requests: [],
      allowedActions: ['join', 'submit'],
    });
    expect(deps.provider).toHaveBeenCalledTimes(1);
    const [url, init] = deps.provider.mock.calls[0]!;
    expect(url.origin).toBe('https://app.upskii.com');
    expect(init.body).not.toContain('private@example.com');
    expect(JSON.parse(init.body)).toMatchObject({
      meetingId,
      presentationKey,
      item: { id: ctx.itemId, kind: ctx.kind },
      operation,
      actor: { scopes: actorLink.scopes },
      presenter: { scopes: hostLink.scopes },
    });
    const signed = createHmac('sha256', secret)
      .update(
        `v1\nPOST\n${url.pathname}\n${init.headers['X-Tuturuuu-Timestamp']}\n`
      )
      .update(init.body)
      .digest('base64url');
    expect(init.headers.Authorization).toBe(`TuturuuuMeet v1=${signed}`);
    expect(init.redirect).toBe('error');
  });
});

describe('live Upskii provider extension', () => {
  const liveContext = {
    ...ctx,
    live: {
      revision: 'v1',
      mode: 'host-paced',
      questionCount: 2,
      questionIndex: 1,
      startAt: 1000,
      deadlineAt: 31000,
      serverNow: 5000,
      leaderboard: true,
      closed: false,
      revealed: false,
      allowGuests: true,
    },
  };
  const state = (operation: UpskiiNativeAction) =>
    run(operation, undefined, true);
  const providerSubmission = () =>
    Response.json({
      liveRevision: 'v1',
      content: {
        kind: 'assessment',
        attempt: {
          status: 'submitted',
          id: 'a1',
          score: 1,
          maxScore: 2,
          answerKey: 'hidden',
        },
      },
      leaderboard: ['Public learner'],
    });

  beforeEach(() => {
    vi.stubEnv('MEET_UPSKII_LIVE_ENABLED', 'true');
    deps.room.mockResolvedValue(liveContext);
  });

  it('uses a signed opaque guest actor only after room policy and rechecks the guest before returning content', async () => {
    const verifyGuest = vi.fn().mockResolvedValue(null);
    const guest = {
      guest: true,
      user: { id: userId },
      meeting: { id: meetingId },
      displayName: 'Learner',
    } as MeetCallRouteAccess;
    const getState = () =>
      runUpskiiNative({
        access: guest,
        admin: {} as Parameters<typeof runUpskiiNative>[0]['admin'],
        operation: { action: 'state' },
        live: true,
        presentationKey,
        secret,
        signal: new AbortController().signal,
        recheckGuest: verifyGuest,
      });
    deps.room.mockResolvedValueOnce({
      ...liveContext,
      live: { ...liveContext.live, allowGuests: false },
    });
    await expect(getState()).rejects.toMatchObject({ status: 403 });
    expect(deps.provider).not.toHaveBeenCalled();
    deps.provider.mockImplementation(async () => providerSubmission());
    expect(await getState()).toEqual({
      content: { kind: 'unavailable' },
      requests: [],
    });
    expect(verifyGuest).toHaveBeenCalledOnce();
    const [url, init] = deps.provider.mock.calls[0]!;
    expect(url.origin).toBe('https://app.upskii.com');
    expect(init.body).not.toContain(userId);
    expect(JSON.parse(init.body).actor).toEqual({
      kind: 'guest',
      guestId: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/u),
    });
  });

  it('requires provider policy to launch after the actor’s permission checks', async () => {
    deps.room.mockResolvedValue(ctx);
    deps.findLink.mockImplementation((id: string) =>
      id === userId
        ? { ...actorLink, scopes: [...actorLink.scopes, 'upskii:meet:start'] }
        : hostLink
    );
    const policy = {
      revision: 'v1',
      allowGuests: false,
      questionCount: 2,
      maxDurationSeconds: 120,
    };
    deps.provider.mockResolvedValue(
      Response.json({ content: { kind: 'unavailable' }, livePolicy: policy })
    );
    await state({
      action: 'live_launch',
      durationSeconds: 60,
      mode: 'self-paced',
      leaderboard: false,
    });
    expect(JSON.parse(deps.provider.mock.calls[0]?.[1].body).operation).toEqual(
      {
        action: 'live_prepare',
        durationSeconds: 60,
        mode: 'self-paced',
        leaderboard: false,
      }
    );
    expect(deps.room.mock.lastCall?.[1]).toMatchObject({
      action: 'upskii.native.live',
      presentationKey,
      policy,
    });
  });

  it('does not use the extension when the gateway flag is off', async () => {
    vi.stubEnv('MEET_UPSKII_LIVE_ENABLED', 'false');
    await expect(state({ action: 'state' })).rejects.toMatchObject({
      status: 404,
    });
    expect(deps.provider).not.toHaveBeenCalled();
  });

  it('stops dispatch when a room closes while links are being validated', async () => {
    deps.room.mockResolvedValueOnce(liveContext).mockResolvedValueOnce({
      ...liveContext,
      live: { ...liveContext.live, closed: true },
    });
    await expect(
      state({ action: 'submit', attemptId: 'a1', answers: [] })
    ).rejects.toMatchObject({ status: 409 });
    expect(deps.provider).not.toHaveBeenCalled();
  });

  it('reuses the canonical submit operation across retries and hides results before reveal', async () => {
    deps.provider.mockImplementation(async () => providerSubmission());
    const operation = {
      action: 'submit',
      attemptId: 'a1',
      answers: [{ questionId: 'q1', value: 'v' }],
      leaderboardOptIn: true,
    } satisfies UpskiiNativeAction;
    for (const result of [await state(operation), await state(operation)]) {
      expect(result).not.toHaveProperty('leaderboard');
      expect(result.content).toEqual({
        kind: 'assessment',
        attempt: { id: 'a1', status: 'submitted', score: null, maxScore: null },
      });
    }
    expect(deps.provider.mock.calls.map(([, init]) => init.body)).toHaveLength(
      2
    );
    expect(deps.provider.mock.calls[0]?.[1].body).toEqual(
      deps.provider.mock.calls[1]?.[1].body
    );
    expect(JSON.parse(deps.provider.mock.calls[0]?.[1].body)).toMatchObject({
      operation,
      live: { revision: 'v1', questionIndex: 1, revealed: false },
    });
    expect(deps.room).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        operation: 'recheck',
        receipt: 'submitted',
      })
    );
  });

  it('returns only a receipt when a confirmed live submit races closure', async () => {
    deps.provider.mockImplementationOnce(async () => {
      deps.room.mockResolvedValueOnce({
        ...liveContext,
        live: { ...liveContext.live, closed: true, revealed: true },
      });
      return providerSubmission();
    });
    expect(
      await state({ action: 'submit', attemptId: 'a1', answers: [] })
    ).toEqual({
      content: { kind: 'submission_received' },
      requests: [],
    });
  });

  it('requires a matching live revision and projects only the active host-paced question', async () => {
    const question = {
      id: 'q1',
      kind: 'short',
      prompt: 'Current question',
      answerKey: 'Secret',
    };
    const provider = (revision: string, questions: unknown[]) =>
      Response.json({
        liveRevision: revision,
        liveQuestionIndex: 1,
        content: {
          kind: 'assessment',
          attempt: {
            status: 'in_progress',
            id: 'a1',
            deadlineAt: null,
            questions,
          },
        },
      });
    deps.provider
      .mockResolvedValueOnce(provider('stale', [question]))
      .mockResolvedValueOnce(
        provider('v1', [question, { ...question, id: 'other' }])
      )
      .mockResolvedValueOnce(provider('v1', [question]));
    await expect(state({ action: 'state' })).rejects.toMatchObject({
      status: 503,
    });
    await expect(state({ action: 'state' })).rejects.toMatchObject({
      status: 503,
    });
    expect((await state({ action: 'state' })).content).toMatchObject({
      kind: 'assessment',
      attempt: {
        questions: [{ id: 'q1', kind: 'short', prompt: 'Current question' }],
      },
    });
    expect(deps.provider).toHaveBeenCalledTimes(3);
  });

  it('releases ranked names only for an enabled and revealed run', async () => {
    deps.provider.mockImplementation(async () => providerSubmission());
    deps.room.mockResolvedValue({
      ...liveContext,
      live: { ...liveContext.live, closed: true, revealed: true },
    });
    expect(await state({ action: 'state' })).toMatchObject({
      content: { kind: 'assessment', attempt: { score: 1, maxScore: 2 } },
      leaderboard: ['Public learner'],
    });
    deps.room.mockResolvedValue({
      ...liveContext,
      live: {
        ...liveContext.live,
        closed: true,
        revealed: true,
        leaderboard: false,
      },
    });
    expect(await state({ action: 'state' })).not.toHaveProperty('leaderboard');
    await expect(
      state({
        action: 'submit',
        attemptId: 'a1',
        answers: [],
        leaderboardOptIn: true,
      })
    ).rejects.toMatchObject({ status: 400 });
  });
});
