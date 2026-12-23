import { beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ getCurrentWorkspaceUser: vi.fn() }));
vi.mock('@tuturuuu/utils/user-helper', () => mocks);

import { GET } from './route';

const link = {
  created_at: '2026-10-01T00:00:00Z',
  platform_user_id: 'account-a',
  virtual_user_id: 'person-a',
  ws_id: 'workspace-a',
};
const load = () =>
  GET(new Request('https://example.invalid/users/me'), {
    params: Promise.resolve({ wsId: 'workspace-a' }),
  });

beforeEach(() => {
  vi.clearAllMocks();
});

it('returns the ids of the link and no contact record', async () => {
  mocks.getCurrentWorkspaceUser.mockResolvedValue({
    ...link,
    workspace_users: { id: 'person-a', note: 'Private note' },
  });

  const response = await load();

  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ data: link });
  expect(mocks.getCurrentWorkspaceUser).toHaveBeenCalledWith('workspace-a');
});

it('answers not found without a link', async () => {
  mocks.getCurrentWorkspaceUser.mockResolvedValue(null);
  expect((await load()).status).toBe(404);
});
