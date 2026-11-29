import { createHmac } from 'node:crypto';
import type { UpskiiNativeAction } from '@tuturuuu/internal-api/upskii-native';
import type { SignedInMeetCallAccess } from '@tuturuuu/meet-core/features/call/server/room-service';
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
  scopes: [],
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
const run = (operation: UpskiiNativeAction) =>
  runUpskiiNative({
    access: {
      user: { id: userId },
      meeting: { id: meetingId },
    } as SignedInMeetCallAccess,
    admin: {} as Parameters<typeof runUpskiiNative>[0]['admin'],
    operation,
    presentationKey,
    secret,
    signal: new AbortController().signal,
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
    deps.room.mockRejectedValueOnce(new Error('lobby'));
    await expect(run({ action: 'state' })).rejects.toThrow('lobby');
    expect(deps.findLink).not.toHaveBeenCalled();
    deps.findLink.mockResolvedValueOnce(null);
    expect(await run({ action: 'state' })).toMatchObject({
      content: { kind: 'link_required' },
    });
    expect(deps.provider).not.toHaveBeenCalled();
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
    expect(deps.room).toHaveBeenLastCalledWith(expect.anything(), {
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
