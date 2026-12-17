import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getPermissions: vi.fn(),
  getSecrets: vi.fn(),
  getWorkspaceTier: vi.fn(),
}));

vi.mock('next/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/server')>()),
  connection: async () => undefined,
}));
vi.mock('@/legacy-api-routes/v1/users/me/session-auth', () => ({
  CURRENT_USER_APP_SESSION_AUTH: { targetApp: ['tasks'] },
}));
vi.mock('@/lib/api-auth', () => ({
  withSessionAuth:
    (handler: (...args: unknown[]) => Promise<Response>) =>
    (request: Request) =>
      handler(
        request,
        { user: { id: 'actor', email: 'actor@example.com' } },
        { wsId: 'personal' }
      ),
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getPermissions: mocks.getPermissions,
  getSecret: () => undefined,
  getSecrets: mocks.getSecrets,
  getWorkspaceTier: mocks.getWorkspaceTier,
}));

import { GET } from './route';

const request = new NextRequest(
  'https://tuturuuu.com/api/v1/workspaces/personal/app-access?userId=another-user'
);

beforeEach(() => {
  vi.resetAllMocks();
  mocks.getSecrets.mockResolvedValue([]);
  mocks.getWorkspaceTier.mockResolvedValue('FREE');
});

describe('workspace app access endpoint', () => {
  it('denies a workspace without access before reading privileged data', async () => {
    mocks.getPermissions.mockResolvedValue(null);
    const response = await GET(request, {
      params: Promise.resolve({ wsId: 'personal' }),
    });
    expect(response.status).toBe(403);
    expect(mocks.getPermissions).toHaveBeenCalledWith({
      user: { id: 'actor', email: 'actor@example.com' },
      wsId: 'personal',
    });
    expect(mocks.getSecrets).not.toHaveBeenCalled();
    expect(mocks.getWorkspaceTier).not.toHaveBeenCalled();
  });

  it('checks effective grants against the canonical workspace and returns app slugs only', async () => {
    mocks.getPermissions.mockResolvedValue({
      wsId: 'canonical-workspace-id',
      containsPermission: (permission: string) =>
        ['manage_calendar', 'view_chat'].includes(permission),
    });
    const response = await GET(request, {
      params: Promise.resolve({ wsId: 'personal' }),
    });
    const data = await response.json();
    expect(response.status).toBe(200);
    expect(mocks.getSecrets).toHaveBeenCalledWith({
      wsId: 'canonical-workspace-id',
      forceAdmin: true,
    });
    expect(mocks.getWorkspaceTier).toHaveBeenCalledWith(
      'canonical-workspace-id',
      { useAdmin: true }
    );
    expect(Object.keys(data)).toEqual(['available']);
    expect(data.available).toContain('calendar');
    expect(data.available).not.toContain('tasks');
    expect(data.available).not.toContain('chat');
  });

  it('lists Slides and Sheets for a workspace with no Office flags', async () => {
    mocks.getPermissions.mockResolvedValue({
      wsId: 'canonical-workspace-id',
      containsPermission: () => false,
    });
    const response = await GET(request, {
      params: Promise.resolve({ wsId: 'personal' }),
    });
    expect(response.status).toBe(200);
    expect((await response.json()).available).toEqual(
      expect.arrayContaining(['slides', 'sheets'])
    );
  });

  it('withholds availability if feature flags could not be loaded', async () => {
    mocks.getPermissions.mockResolvedValue({ wsId: 'canonical-workspace-id' });
    mocks.getSecrets.mockResolvedValue(null);
    expect(
      (await GET(request, { params: Promise.resolve({ wsId: 'personal' }) }))
        .status
    ).toBe(503);
  });
});
