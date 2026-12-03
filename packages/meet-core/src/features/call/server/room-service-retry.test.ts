// @vitest-environment node
import { MeetAiRefusalCode as Code } from '@tuturuuu/internal-api/meet-ai-refusal';
import { cookies } from 'next/headers';
import { afterEach, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('next/headers', () => ({ cookies: vi.fn() }));
vi.mock('@tuturuuu/storage-core/workspace-storage-provider', () => ({
  WorkspaceStorageError: class extends Error {},
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: vi.fn(),
}));
vi.mock('@tuturuuu/utils/account-benefits-server', () => ({
  AccountServiceError: class extends Error {},
}));
vi.mock('../lib/call-access', () => ({
  getMeetCallAccess: vi.fn(),
  MeetCallAccessError: class extends Error {
    constructor(
      public status: number,
      message: string,
      public code?: string,
      public retryAfterSeconds?: number
    ) {
      super(message);
    }
  },
}));
vi.mock('../lib/call-session', () => ({
  getMeetCallSession: async () => ({
    realtimeUrl: 'wss://realtime.test/realtime',
    token: 'synthetic-test',
  }),
}));
vi.mock('../lib/guest-access', () => ({ getMeetGuestCallAccess: vi.fn() }));
vi.mock('../lib/guest-session', () => ({ MEET_GUEST_COOKIE: 'guest' }));

import { QUIZ_ARENA_REFUSAL } from '@tuturuuu/realtime/meet';
import { getMeetCallAccess } from '../lib/call-access';
import {
  callRoomService,
  meetCallRoomRoute,
  parseRetryAfter,
  wasFailureLogged,
} from './room-service';

const access = {
  meeting: { id: 'meeting', ws_id: 'ws' },
  user: { id: 'user' },
  isHost: true,
  displayName: 'Host',
  admission: 'open',
  canReadWorkspace: true,
} as never;
const ok = () => Response.json({ recordings: [] });
const status = (code: number) => new Response('boom', { status: code });

afterEach(() => vi.unstubAllGlobals());

it('repeats a read once when the room answers 5xx while ending', async () => {
  const fetchMock = vi
    .fn()
    .mockResolvedValueOnce(status(500))
    .mockResolvedValueOnce(ok());
  vi.stubGlobal('fetch', fetchMock);
  await expect(
    callRoomService(access, { action: 'recording.list' }, { retryRead: true })
  ).resolves.toEqual({ recordings: [] });
  expect(fetchMock).toHaveBeenCalledTimes(2);
});

it('does not repeat a command that is not a read', async () => {
  const fetchMock = vi.fn().mockResolvedValue(status(500));
  vi.stubGlobal('fetch', fetchMock);
  await expect(
    callRoomService(access, { action: 'recording.save' })
  ).rejects.toMatchObject({ status: 500, retryAfterSeconds: undefined });
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

it('leaves a dropped request from a non-read command as it was', async () => {
  const dropped = new TypeError('fetch failed');
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(dropped));
  await expect(
    callRoomService(access, { action: 'recording.save' })
  ).rejects.toBe(dropped);
});

it('marks a read that still fails with 5xx as retryable', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(status(500)));
  await expect(
    callRoomService(access, { action: 'recording.list' }, { retryRead: true })
  ).rejects.toMatchObject({ status: 500, retryAfterSeconds: 1 });
});

it('does not repeat a refusal', async () => {
  const fetchMock = vi.fn().mockResolvedValue(status(403));
  vi.stubGlobal('fetch', fetchMock);
  await expect(
    callRoomService(access, { action: 'recording.list' }, { retryRead: true })
  ).rejects.toMatchObject({ status: 403, retryAfterSeconds: undefined });
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

it('reports a room that stays unreachable as retryable, not a 500', async () => {
  const fetchMock = vi
    .fn()
    .mockRejectedValue(new DOMException('t', 'TimeoutError'));
  vi.stubGlobal('fetch', fetchMock);
  await expect(
    callRoomService(access, { action: 'recording.list' }, { retryRead: true })
  ).rejects.toMatchObject({ status: 503, retryAfterSeconds: 1 });
  expect(fetchMock).toHaveBeenCalledTimes(2);
});

it('keeps a fixed refusal code from the room, never its message', async () => {
  vi.stubGlobal(
    'fetch',
    vi
      .fn()
      .mockResolvedValue(
        Response.json(
          { code: 'MEET_SELF_SESSION_LIVE', error: 'room text' },
          { status: 409 }
        )
      )
  );
  const error = await callRoomService(access, {
    action: 'transcript.session',
  }).catch((caught: unknown) => caught);
  expect(error).toMatchObject({
    status: 409,
    code: 'MEET_SELF_SESSION_LIVE',
    message: 'Room action is unavailable',
  });
});

it('drops a refusal code outside the allowlist or a missing one', async () => {
  vi.stubGlobal(
    'fetch',
    vi
      .fn()
      .mockResolvedValueOnce(
        Response.json({ code: 'SOME_INTERNAL_CODE' }, { status: 403 })
      )
      .mockResolvedValueOnce(new Response('plain', { status: 400 }))
  );
  for (let index = 0; index < 2; index++)
    await expect(
      callRoomService(access, { action: 'transcript.session' })
    ).rejects.toMatchObject({ code: undefined });
});

const attendeeLimit = {
  code: Code.MiraAttendeeLimitReached,
  limit: 'per_person',
  canRaise: true,
} as const;

it.each([
  {
    name: 'bare attendee limit',
    fromRoom: { code: Code.MiraAttendeeLimitReached },
    expected: {
      code: Code.RateLimited,
      error: 'Meet AI is rate limited. Try again later.',
      refusal: { code: Code.RateLimited, fix: 'retry' },
    },
  },
  {
    name: 'validated attendee limit',
    fromRoom: attendeeLimit,
    expected: {
      ...attendeeLimit,
      error: 'Mira reached a room answer limit.',
      refusal: attendeeLimit,
    },
  },
])('serializes a $name safely', async ({ fromRoom, expected }) => {
  vi.mocked(cookies).mockResolvedValue({
    get: () => undefined,
  } as Awaited<ReturnType<typeof cookies>>);
  vi.mocked(getMeetCallAccess).mockResolvedValue(access);
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue(
      Response.json(
        {
          ...fromRoom,
          error: 'Synthetic internal diagnostic',
        },
        { status: 429 }
      )
    )
  );

  const response = await meetCallRoomRoute(
    new Request('https://meet.test/api/meet-call/meeting/assistant', {
      headers: { Origin: 'https://meet.test' },
      method: 'POST',
    }),
    'meeting',
    false,
    (actor) =>
      callRoomService(actor, { action: 'ai.reserve', messageId: 'fixture' }),
    { aiRefusals: true }
  );
  expect(response.status).toBe(429);
  await expect(response.json()).resolves.toEqual(expected);
});

it.each([
  [409, 'Buzzers are locked', QUIZ_ARENA_REFUSAL.buzzersLocked],
  [409, 'Wait for your buzz turn', QUIZ_ARENA_REFUSAL.notYourTurn],
  [400, 'Wager is too high', QUIZ_ARENA_REFUSAL.wagerTooHigh],
])(
  'sends a refused Quiz Arena play to the browser as its code (%s %s)',
  async (status, roomText, code) => {
    vi.mocked(cookies).mockResolvedValue({
      get: () => undefined,
    } as Awaited<ReturnType<typeof cookies>>);
    vi.mocked(getMeetCallAccess).mockResolvedValue(access);
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(Response.json({ error: roomText, code }, { status }))
    );
    const response = await meetCallRoomRoute(
      new Request('https://meet.test/api/meet-call/meeting/quiz-arena', {
        headers: { Origin: 'https://meet.test' },
        method: 'POST',
      }),
      'meeting',
      true,
      (actor) =>
        callRoomService(actor, { action: 'arena.buzz', tileId: 'tile' })
    );
    expect(response.status).toBe(status);
    const body = await response.json();
    expect(body.code).toBe(code);
    expect(JSON.stringify(body)).not.toContain(roomText);
  }
);

it('forwards the room Mira notice-mode refusal code', async () => {
  vi.stubGlobal(
    'fetch',
    vi
      .fn()
      .mockResolvedValue(
        Response.json({ code: 'MIRA_ROOM_NOTICE_MODE_STALE' }, { status: 409 })
      )
  );
  await expect(
    callRoomService(access, { action: 'mira.room.choice' })
  ).rejects.toMatchObject({ status: 409, code: 'MIRA_ROOM_NOTICE_MODE_STALE' });
});

it.each([
  [429, '12', 12],
  [503, '0', 1],
  // A date already past reads as one second.
  [503, 'Wed, 21 Oct 2015 07:28:30 GMT', 1],
  [500, 'soon', undefined],
  [409, '12', undefined],
])(
  'passes a %s Retry-After of %s through as %s seconds',
  async (code, header, retryAfterSeconds) => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response('{}', {
          status: code,
          headers: { 'Retry-After': header },
        })
      )
    );
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    await expect(
      callRoomService(access, { action: 'personal.begin' })
    ).rejects.toMatchObject({ status: code, retryAfterSeconds });
    errors.mockRestore();
  }
);

it('reads Retry-After as delay seconds or an HTTP date, within an hour', () => {
  const now = Date.parse('2026-01-01T00:00:00Z');
  expect(parseRetryAfter('30', now)).toBe(30);
  expect(parseRetryAfter('Thu, 01 Jan 2026 00:00:10 GMT', now)).toBe(10);
  expect(parseRetryAfter('86400', now)).toBe(3600);
  expect(parseRetryAfter('soon', now)).toBeUndefined();
  expect(parseRetryAfter(null, now)).toBeUndefined();
});

it('logs each room failure once and marks it as logged', async () => {
  const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
  const failure = (call: Promise<unknown>) =>
    call.then(
      () => {
        throw new Error('expected a failure');
      },
      (error: unknown) => error
    );
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(status(503)));
  const failed = await failure(
    callRoomService(access, { action: 'personal.begin' })
  );
  expect(failed).toMatchObject({ status: 503, action: 'personal.begin' });
  expect(wasFailureLogged(failed)).toBe(true);
  expect(errors).toHaveBeenCalledTimes(1);
  // A dropped request a caller may swallow is logged and marked too.
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('dropped')));
  const dropped = await failure(
    callRoomService(access, { action: 'personal.finish' })
  );
  expect(dropped).toBeInstanceOf(TypeError);
  expect(wasFailureLogged(dropped)).toBe(true);
  expect(errors).toHaveBeenCalledTimes(2);
  // A refusal is not a failure: neither logged nor marked.
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(status(429)));
  const busy = await failure(
    callRoomService(access, { action: 'personal.begin' })
  );
  expect(wasFailureLogged(busy)).toBe(false);
  expect(errors).toHaveBeenCalledTimes(2);
  errors.mockRestore();
});

it('passes a poll analysis lease refusal through with its retry hint', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue(
      Response.json(
        {
          error: 'Analysis in progress',
          code: 'POLL_ANALYSIS_BUSY',
          retryAfterSeconds: 42,
        },
        { status: 409, headers: { 'Retry-After': '42' } }
      )
    )
  );
  await expect(
    callRoomService(access, { action: 'poll.analysis.input', pollId: 'p' })
  ).rejects.toMatchObject({
    status: 409,
    code: 'POLL_ANALYSIS_BUSY',
    retryAfterSeconds: 42,
  });
  // Without the header, the body's hint still reaches the caller.
  vi.stubGlobal(
    'fetch',
    vi
      .fn()
      .mockResolvedValue(
        Response.json(
          { code: 'POLL_ANALYSIS_BUSY', retryAfterSeconds: 7.2 },
          { status: 409 }
        )
      )
  );
  await expect(
    callRoomService(access, { action: 'poll.analysis.input', pollId: 'p' })
  ).rejects.toMatchObject({ code: 'POLL_ANALYSIS_BUSY', retryAfterSeconds: 8 });
});

const busyRefusal = (body: string, header?: string) =>
  new Response(body, {
    status: 409,
    headers: {
      'Content-Type': 'application/json',
      ...(header ? { 'Retry-After': header } : {}),
    },
  });

it.each([
  ['a huge finite body hint', '1e308', undefined, 90],
  ['an infinite body hint', '1e309', undefined, undefined],
  ['a negative body hint', '-5', undefined, 1],
  ['a string body hint', '"12"', undefined, undefined],
  ['a NaN string body hint', '"NaN"', undefined, undefined],
  ['a long header', '7', '600', 90],
  ['a header over a body hint', '1e308', '12', 12],
])(
  'bounds the poll analysis busy hint for %s to the lease',
  async (_name, hint, header, retryAfterSeconds) => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(
          busyRefusal(
            `{"code":"POLL_ANALYSIS_BUSY","retryAfterSeconds":${hint}}`,
            header
          )
        )
    );
    const failure = await callRoomService(access, {
      action: 'poll.analysis.input',
      pollId: 'p',
    }).catch((error: unknown) => error);
    expect(failure).toMatchObject({ status: 409, code: 'POLL_ANALYSIS_BUSY' });
    expect((failure as { retryAfterSeconds?: number }).retryAfterSeconds).toBe(
      retryAfterSeconds
    );
  }
);

it.each([
  ['1e308', '90', 90],
  ['1e309', null, undefined],
])(
  'sends a busy analysis refusal as 409 with its code and a bounded hint (%s)',
  async (hint, header, retryAfterSeconds) => {
    vi.mocked(cookies).mockResolvedValue({
      get: () => undefined,
    } as Awaited<ReturnType<typeof cookies>>);
    vi.mocked(getMeetCallAccess).mockResolvedValue(access);
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(
          busyRefusal(
            `{"code":"POLL_ANALYSIS_BUSY","retryAfterSeconds":${hint}}`
          )
        )
    );
    const response = await meetCallRoomRoute(
      new Request('https://meet.test/api/meet-call/meeting/polls', {
        headers: { Origin: 'https://meet.test' },
        method: 'POST',
      }),
      'meeting',
      false,
      (actor) =>
        callRoomService(actor, { action: 'poll.analysis.input', pollId: 'p' }),
      { aiRefusals: true }
    );
    expect(response.status).toBe(409);
    expect(response.headers.get('Retry-After')).toBe(header);
    const body = await response.json();
    expect(body.code).toBe('POLL_ANALYSIS_BUSY');
    expect(body.retryAfterSeconds).toBe(retryAfterSeconds);
  }
);
