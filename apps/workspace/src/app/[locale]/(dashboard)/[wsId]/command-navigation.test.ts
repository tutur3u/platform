// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WorkspaceCommandNavigationLinks } from './command-navigation';

const mocks = vi.hoisted(() => ({
  permissions: vi.fn(),
  secrets: vi.fn(),
}));

vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getPermissions: mocks.permissions,
  getSecrets: mocks.secrets,
  getSecret: (name: string, list: { name: string; value: string }[]) =>
    list.find((entry) => entry.name === name),
}));
vi.mock('next-intl/server', () => ({
  getTranslations: async () => (key: string) => key,
}));

afterEach(() => vi.resetAllMocks());

describe('WorkspaceCommandNavigationLinks (apps/workspace)', () => {
  it('returns empty links for denied or guest workspaces', async () => {
    mocks.secrets.mockResolvedValue([]);
    mocks.permissions.mockResolvedValue(null);

    const links = await WorkspaceCommandNavigationLinks({
      isPersonal: false,
      personalOrWsId: 'team-ws',
      user: { email: 'member@example.test', id: 'user-1' },
      wsId: '22222222-2222-4222-8222-222222222222',
    });

    expect(links).toEqual([]);
  });

  it('exposes Dashboard, Mira, and Notes on team workspaces when permitted', async () => {
    mocks.secrets.mockResolvedValue([]);
    mocks.permissions.mockResolvedValue({ withoutPermission: () => false });

    const links = await WorkspaceCommandNavigationLinks({
      isPersonal: false,
      personalOrWsId: 'team-ws',
      user: { email: 'member@example.test', id: 'user-1' },
      wsId: '22222222-2222-4222-8222-222222222222',
    });

    expect(links.map((link) => link.href)).toEqual([
      '/team-ws',
      '/personal',
      '/team-ws/notes',
    ]);
  });

  it('omits Notes when AI-only or missing manage_documents and omits Mira on personal workspace', async () => {
    mocks.secrets.mockResolvedValue([
      { name: 'ENABLE_AI_ONLY', value: 'true' },
    ]);
    mocks.permissions.mockResolvedValue({ withoutPermission: () => false });

    const links = await WorkspaceCommandNavigationLinks({
      isPersonal: true,
      personalOrWsId: 'personal',
      user: { email: 'member@example.test', id: 'user-1' },
      wsId: '22222222-2222-4222-8222-222222222222',
    });

    expect(links.map((link) => link.href)).toEqual(['/personal']);
  });
});
