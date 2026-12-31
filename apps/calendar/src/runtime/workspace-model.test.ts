import { beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  actor: vi.fn(),
  profile: vi.fn(),
  workspace: vi.fn(),
  invitation: vi.fn(),
  connections: vi.fn(),
}));
vi.mock('@tanstack/react-start/server-only', () => ({}));
vi.mock('@tuturuuu/satellite/auth', async () => ({
  getSatelliteAppSessionUser: mocks.actor,
  deferSatelliteCurrentUser: async (app: string) => ({
    read: Promise.resolve(mocks.profile(app)).then((user) => ({
      user,
      profileRead: true,
    })),
  }),
  satelliteUserForActor: (
    await vi.importActual<typeof import('@tuturuuu/satellite/auth-request')>(
      '@tuturuuu/satellite/auth-request'
    )
  ).satelliteUserForActor,
}));
vi.mock('@tuturuuu/satellite/workspace-invitation', () => ({
  getPendingWorkspaceInvitation: mocks.invitation,
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => ({
    from: (table: string) => {
      const query = Object.assign(
        Promise.resolve({ data: [{ id: 'my-account' }], error: null }),
        { eq: () => query, order: mocks.connections, select: () => query }
      );
      if (table !== 'calendar_connections') return query;
      return { select: () => ({ eq: () => ({ order: mocks.connections }) }) };
    },
    rpc: async () => ({ data: false, error: null }),
  }),
}));
vi.mock('@tuturuuu/utils/request-workspace', () => ({
  getRequestWorkspace: mocks.workspace,
}));

import { withCalendarRequest } from './request-context';
import { workspaceModel, workspaceShellModel } from './workspace-model.server';

function load() {
  return withCalendarRequest(
    {
      request: new Request('https://calendar.example.test/ws'),
      appBase: '',
      responseHeaders: new Headers(),
      waitUntil: () => {},
    },
    async () => {
      const scope = await workspaceModel('ws');
      if (scope.kind === 'invitation') return scope;
      return workspaceShellModel(scope);
    }
  );
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.actor.mockResolvedValue({ id: 'actor' });
  mocks.profile.mockResolvedValue({ id: 'actor', display_name: 'Ada' });
  mocks.workspace.mockResolvedValue({ id: 'ws', joined: true });
  mocks.invitation.mockResolvedValue(null);
  mocks.connections.mockResolvedValue({ data: [{ id: 'connection' }] });
});

it('hands over the shell while the profile is still pending', async () => {
  mocks.profile.mockReturnValue(new Promise(() => {}));
  await expect(load()).resolves.toMatchObject({
    kind: 'workspace',
    user: { id: 'actor' },
    calendarConnections: [{ id: 'connection' }],
  });
});

it('hands over no name, account or provider calendar of a colleague', async () => {
  mocks.connections.mockResolvedValue({
    data: [
      { id: 'own', auth_token_id: 'my-account', calendar_name: 'Mine' },
      {
        id: 'theirs',
        auth_token_id: 'their-account',
        calendar_id: 'colleague@example.test',
        calendar_name: 'Private name',
      },
    ],
  });
  const model = await load();
  if (model.kind !== 'workspace') throw new Error('expected a workspace');
  expect(model.calendarConnections).toMatchObject([
    { id: 'own', calendar_name: 'Mine', owner: 'you' },
    { id: 'theirs', name_hidden: true, owner: 'colleague' },
  ]);
  expect(JSON.stringify(model.calendarConnections)).not.toMatch(
    /their-account|colleague@|Private name/
  );
});

it('opens without connections when they cannot be read', async () => {
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  try {
    mocks.connections.mockResolvedValue({ data: null, error: { code: '1' } });
    await expect(load()).resolves.toMatchObject({ calendarConnections: [] });
  } finally {
    log.mockRestore();
  }
});

it.each([
  ['actor', { user: { id: 'actor', display_name: 'N' }, profileRead: true }],
  ['other', { user: null, profileRead: false }],
])('hands over only its own actor’s profile (%s)', async (id, expected) => {
  mocks.profile.mockResolvedValue({ id, display_name: 'N' });
  const model = await load();
  if (model.kind !== 'workspace') throw new Error('expected a workspace');
  await expect(model.profile).resolves.toEqual(expected);
});

it.each([
  ['a signed-out visitor', () => mocks.actor.mockResolvedValue(null)],
  ['a missing workspace', () => mocks.workspace.mockResolvedValue(null)],
  [
    'a workspace the actor has not joined',
    () => mocks.workspace.mockResolvedValue({ id: 'ws', joined: false }),
  ],
  [
    'a failed access check',
    () => mocks.workspace.mockRejectedValue(new Error('unavailable')),
  ],
])('sends nothing and asks for no profile for %s', async (_case, arrange) => {
  arrange();
  await expect(load()).rejects.toBeDefined();
  expect(mocks.profile).not.toHaveBeenCalled();
  expect(mocks.connections).not.toHaveBeenCalled();
});

it('gives an invited visitor the invitation alone', async () => {
  mocks.workspace.mockResolvedValue({ id: 'ws', joined: false });
  mocks.invitation.mockResolvedValue({ id: 'invite' });
  await expect(load()).resolves.toEqual({
    kind: 'invitation',
    invitation: { id: 'invite' },
  });
  expect(mocks.profile).not.toHaveBeenCalled();
});
