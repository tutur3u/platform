import { AccountServiceError } from '@tuturuuu/utils/account-benefits-server';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { z } from 'zod';

const mocks = vi.hoisted(() => {
  const single = vi.fn();
  const query = { select: vi.fn(), eq: vi.fn(), single };
  query.select.mockReturnValue(query);
  query.eq.mockReturnValue(query);
  return { query, single, from: vi.fn(() => query) };
});
vi.mock('server-only', () => ({}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => ({ from: mocks.from }),
}));
vi.mock('next/headers', () => ({
  cookies: async () => ({ get: () => undefined }),
}));
vi.mock('../lib/guest-access', () => ({
  getMeetGuestCallAccess: vi.fn(),
}));
vi.mock('@tuturuuu/storage-core/workspace-storage-provider', () => ({
  WorkspaceStorageError: class extends Error {},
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
vi.mock('../lib/call-session', () => ({ getMeetCallSession: vi.fn() }));

import { getMeetCallAccess, MeetCallAccessError } from '../lib/call-access';
import { getMeetCallSession } from '../lib/call-session';
import {
  callRoomService,
  markFailureLogged,
  personalWorkspace,
  roomRoute,
} from './room-service';

beforeEach(() => vi.clearAllMocks());
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it.each([false, null])(
  'resolves an active personal Drive with deleted=%s',
  async (deleted) => {
    mocks.single.mockResolvedValue({
      data: { id: 'personal-drive', deleted },
      error: null,
    });
    await expect(personalWorkspace('creator')).resolves.toBe('personal-drive');
    expect(mocks.from).toHaveBeenCalledWith('workspaces');
    expect(mocks.query.select).toHaveBeenCalledWith('id, deleted');
    expect(mocks.query.eq).toHaveBeenCalledWith('creator_id', 'creator');
    expect(mocks.query.eq).toHaveBeenCalledWith('personal', true);
  }
);

it.each([
  { data: { id: 'deleted-drive', deleted: true }, error: null },
  { data: null, error: null },
  { data: null, error: { message: 'database unavailable' } },
])('rejects unavailable or deleted personal Drives', async (result) => {
  mocks.single.mockResolvedValue(result);
  await expect(personalWorkspace('creator')).rejects.toMatchObject({
    status: 503,
  });
});

it('enforces the real same-origin check on room actions', async () => {
  // Meet's real origin: apps/meet/cloudflare/one-origin.ts (subdomainOrigin).
  const url = 'https://meet.tuturuuu.com/api/meet-live/meeting';
  const run = vi.fn(async () => ({ ok: true }));
  vi.mocked(getMeetCallAccess).mockResolvedValue({} as never);
  for (const headers of [
    { Origin: 'https://attacker.example' },
    {} as Record<string, string>,
  ]) {
    const response = await roomRoute(
      new Request(url, { method: 'POST', headers }),
      'meeting',
      run
    );
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: 'Invalid origin' });
  }
  expect(getMeetCallAccess).not.toHaveBeenCalled();
  expect(run).not.toHaveBeenCalled();
  const trusted = await roomRoute(
    new Request(url, {
      method: 'POST',
      headers: { Origin: 'https://meet.tuturuuu.com' },
    }),
    'meeting',
    run
  );
  expect(trusted.status).toBe(200);
  expect(await trusted.json()).toEqual({ ok: true });
  expect(run).toHaveBeenCalledTimes(1);
});

it('sends the Run refusal code, retry hint and Retry-After header', async () => {
  const url = 'https://meet.tuturuuu.com/api/meet-call/meeting/programming';
  vi.mocked(getMeetCallAccess).mockResolvedValue({} as never);
  const refuse = (error: Error) =>
    roomRoute(
      new Request(url, {
        method: 'POST',
        headers: { Origin: 'https://meet.tuturuuu.com' },
      }),
      'meeting',
      async () => {
        throw error;
      }
    );
  const cases = [
    [503, 'PLAYGROUND_UNAVAILABLE', 30],
    [503, 'PLAYGROUND_NOT_CONFIGURED', undefined],
    [503, 'PLAYGROUND_RECEIPT_UNAVAILABLE', undefined],
    [429, 'PLAYGROUND_BUSY', 5],
    [429, 'PLAYGROUND_QUOTA', 420],
  ] as const;
  for (const [status, code, retryAfterSeconds] of cases) {
    const response = await refuse(
      new MeetCallAccessError(status, 'Refused', code, retryAfterSeconds)
    );
    expect(response.status).toBe(status);
    expect(response.headers.get('Retry-After')).toBe(
      retryAfterSeconds === undefined ? null : String(retryAfterSeconds)
    );
    expect(await response.json()).toEqual({
      code,
      error: 'Refused',
      ...(retryAfterSeconds === undefined ? {} : { retryAfterSeconds }),
    });
  }
  const conflict = await refuse(
    new MeetCallAccessError(409, 'Conflict', 'PLAYGROUND_REQUEST_CONFLICT')
  );
  expect(conflict.status).toBe(409);
  expect(conflict.headers.get('Retry-After')).toBeNull();
  expect(await conflict.json()).toEqual({
    code: 'PLAYGROUND_REQUEST_CONFLICT',
    error: 'Conflict',
  });
});

it.each([
  {
    name: 'malformed JSON',
    run: (request: Request) => request.json(),
    status: 400,
    code: 'invalid_request',
    error: 'Invalid room request',
  },
  {
    name: 'schema failure',
    run: () => z.uuid().parse('internal value'),
    status: 400,
    code: 'invalid_request',
    error: 'Invalid room request',
  },
  {
    name: 'account validation failure',
    run: () => {
      throw new AccountServiceError(400, 'internal');
    },
    status: 400,
    code: 'invalid_request',
    error: 'Invalid room request',
  },
  {
    name: 'account service outage',
    run: () => {
      throw new AccountServiceError(503, 'internal');
    },
    status: 503,
    code: 'room_unavailable',
    error: 'Room action is unavailable',
  },
])('returns a safe refusal for $name', async ({ status, code, error, run }) => {
  vi.mocked(getMeetCallAccess).mockResolvedValue({} as never);
  const request = new Request(
    'https://meet.tuturuuu.com/api/meet-call/meeting/programming?run',
    {
      method: 'POST',
      headers: { Origin: 'https://meet.tuturuuu.com' },
      body: '{',
    }
  );
  const response = await roomRoute(request, 'meeting', async () =>
    run(request)
  );
  expect(response.status).toBe(status);
  expect(await response.json()).toEqual({ code, error });
});

it('skips logging a failure its route already logged', async () => {
  vi.mocked(getMeetCallAccess).mockResolvedValue({} as never);
  const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
  const fail = (error: Error) =>
    roomRoute(
      new Request('https://meet.tuturuuu.com/api/meet-call/meeting/x', {
        method: 'POST',
        headers: { Origin: 'https://meet.tuturuuu.com' },
      }),
      'meeting',
      async () => {
        throw error;
      }
    );
  const logged = markFailureLogged(
    new MeetCallAccessError(503, 'Unavailable', 'MIRA_PRIVATE_ROOM_UNAVAILABLE')
  );
  expect((await fail(logged)).status).toBe(503);
  expect(errors).not.toHaveBeenCalled();
  const fresh = await fail(new MeetCallAccessError(503, 'Unavailable'));
  expect(fresh.status).toBe(503);
  expect(errors).toHaveBeenCalledTimes(1);
  errors.mockRestore();
});

function runDocumentRoomRead() {
  vi.mocked(getMeetCallAccess).mockResolvedValue({
    meeting: { id: 'meeting', ws_id: 'workspace' },
    user: { id: 'participant' },
  } as Awaited<ReturnType<typeof getMeetCallAccess>>);
  return roomRoute(
    new Request('https://meet.example.invalid/api/meet-call/meeting/document'),
    'meeting',
    (access) => callRoomService(access, { action: 'programming.read' })
  );
}

it.each([
  [500, 'room_service_failed'],
  [503, 'room_unavailable'],
])(
  'logs the document room read action and safe code on HTTP %i',
  async (status, code) => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.mocked(getMeetCallSession).mockResolvedValue({
      token: 'fixture-ticket',
      realtimeUrl: 'wss://realtime.example.invalid/realtime',
    } as Awaited<ReturnType<typeof getMeetCallSession>>);
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(
          Response.json({ code: 'private_upstream_details' }, { status })
        )
    );

    const response = await runDocumentRoomRead();
    expect(response.status).toBe(status);
    expect(await response.json()).toEqual({
      ...(status === 503 ? { code } : {}),
      error: 'Room action is unavailable',
    });
    expect(errors).toHaveBeenCalledExactlyOnceWith('Meet room service failed', {
      action: 'programming.read',
      status,
      code,
    });
  }
);

it('logs the document room read action when session preparation fails', async () => {
  const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.mocked(getMeetCallSession).mockRejectedValue(new Error('fixture'));
  expect((await runDocumentRoomRead()).status).toBe(500);
  expect(errors).toHaveBeenCalledExactlyOnceWith('Meet room action failed', {
    action: 'programming.read',
    code: 'room_action_failed',
    name: 'Error',
    status: 500,
  });
});
