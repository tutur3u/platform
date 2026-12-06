import { beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
}));
vi.mock('@/lib/workspace-encryption', () => ({
  decryptEventsFromStorage: async (rows: unknown) => rows,
}));
vi.mock('./invited-events', () => ({ listInvitedEvents: mocks.list }));

import { readInvitedEventsForPersonalCalendar } from './invited-events-read';

const USER = 'user-1';
const RANGE = {
  startAt: '2026-12-01T00:00:00.000Z',
  endAt: '2026-12-31T00:00:00.000Z',
};

function admin(
  workspace: unknown,
  {
    error = null,
    auth = { data: { user: { id: 'organizer' } }, error: null },
  }: { error?: unknown; auth?: { data: unknown; error: unknown } } = {}
) {
  const query = {
    select: vi.fn(),
    eq: vi.fn(),
    maybeSingle: vi.fn().mockResolvedValue({ data: workspace, error }),
  };
  query.select.mockReturnValue(query);
  query.eq.mockReturnValue(query);
  return {
    from: vi.fn().mockReturnValue(query),
    auth: { admin: { getUserById: vi.fn().mockResolvedValue(auth) } },
  } as never;
}

beforeEach(() => {
  mocks.list.mockReset();
  mocks.list.mockResolvedValue([{ id: 'invited', locked: true }]);
});

function read(sbAdmin: never, wsId = 'personal-ws') {
  return readInvitedEventsForPersonalCalendar({
    sbAdmin,
    wsId,
    userId: USER,
    ...RANGE,
  });
}

it('reads invitations for the viewer’s own personal workspace', async () => {
  await expect(
    read(admin({ personal: true, creator_id: USER }))
  ).resolves.toEqual([{ id: 'invited', locked: true }]);
  expect(mocks.list).toHaveBeenCalledWith(expect.any(Object), {
    viewerId: USER,
    ownWsId: 'personal-ws',
    ...RANGE,
  });
});

it.each([
  ['a team workspace', { personal: false, creator_id: USER }],
  [
    'someone else’s personal workspace',
    { personal: true, creator_id: 'other' },
  ],
  ['a missing workspace', null],
])('returns nothing for %s', async (_label, workspace) => {
  await expect(read(admin(workspace))).resolves.toEqual([]);
  expect(mocks.list).not.toHaveBeenCalled();
});

it('returns nothing when the workspace lookup fails', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  try {
    await expect(
      read(admin(null, { error: { message: 'unavailable' } }))
    ).resolves.toEqual([]);
    expect(mocks.list).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledTimes(1);
  } finally {
    warn.mockRestore();
  }
});

it('reads an Auth error as an unknown user, which grants no trust', async () => {
  await read(
    admin(
      { personal: true, creator_id: USER },
      {
        auth: {
          data: { user: { email: 'organizer@tuturuuu.com' } },
          error: { message: 'unavailable' },
        },
      }
    )
  );
  const [deps] = mocks.list.mock.calls[0] ?? [];
  await expect(deps.getAuthUser('organizer')).resolves.toBeNull();
});
