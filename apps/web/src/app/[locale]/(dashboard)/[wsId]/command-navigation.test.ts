// @vitest-environment node
import { ROOT_WORKSPACE_ID } from '@tuturuuu/utils/constants';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WorkspaceCommandNavigationLinks } from './command-navigation';

const mocks = vi.hoisted(() => ({
  edufest: vi.fn(),
  feedbackStaff: vi.fn(),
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
vi.mock('@/lib/product-feedback-staff', () => ({
  getFeedbackStaffIdentity: mocks.feedbackStaff,
}));
vi.mock('@/lib/edufest-2026/staff-access', () => ({
  resolveEdufestStaffAccess: mocks.edufest,
}));

afterEach(() => vi.resetAllMocks());

describe('WorkspaceCommandNavigationLinks', () => {
  it('returns empty links without calling staff checks for denied or guest workspaces', async () => {
    mocks.secrets.mockResolvedValue([]);
    mocks.permissions.mockResolvedValue(null);

    const links = await WorkspaceCommandNavigationLinks({
      isPersonal: false,
      personalOrWsId: 'team-ws',
      user: { email: 'staff@tuturuuu.com', id: 'user-1' },
      wsId: ROOT_WORKSPACE_ID,
    });

    expect(links).toEqual([]);
    expect(mocks.feedbackStaff).not.toHaveBeenCalled();
    expect(mocks.edufest).not.toHaveBeenCalled();
  });

  it('exposes personal platform pages (Notes, Personal journal, Link shortener, Worlds) when permitted', async () => {
    mocks.secrets.mockResolvedValue([
      { name: 'ENABLE_LINK_SHORTENER', value: 'true' },
    ]);
    mocks.permissions.mockResolvedValue({
      withoutPermission: () => false,
    });

    const links = await WorkspaceCommandNavigationLinks({
      isPersonal: true,
      personalOrWsId: 'personal',
      user: { email: 'member@example.test', id: 'user-1' },
      wsId: '22222222-2222-4222-8222-222222222222',
    });

    expect(links.map((link) => link.href)).toEqual([
      '/personal',
      '/personal/notes',
      '/personal/personal-journal',
      '/personal/link-shortener',
      '/personal/worlds',
    ]);
    expect(mocks.feedbackStaff).not.toHaveBeenCalled();
    expect(mocks.edufest).not.toHaveBeenCalled();
  });

  it('omits personal-journal on team workspaces, includes Mira, and honors permissions and flags', async () => {
    mocks.secrets.mockResolvedValue([]);
    mocks.permissions.mockResolvedValue({
      withoutPermission: (permission: string) =>
        permission === 'manage_workspace_settings',
    });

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

  it('exposes staff consoles (feedback, chat reports, edufest) only to verified corporate staff', async () => {
    mocks.secrets.mockResolvedValue([]);
    mocks.permissions.mockResolvedValue({
      withoutPermission: () => false,
    });
    mocks.feedbackStaff.mockResolvedValue('staff-1');
    mocks.edufest.mockResolvedValue({ ok: true });

    const links = await WorkspaceCommandNavigationLinks({
      isPersonal: false,
      personalOrWsId: 'internal',
      user: { email: 'staff@tuturuuu.com', id: 'staff-1' },
      wsId: ROOT_WORKSPACE_ID,
    });

    expect(links.map((link) => link.href)).toEqual([
      '/internal',
      '/personal',
      '/internal/notes',
      '/internal/link-shortener',
      '/internal/worlds',
      '/internal/feedback',
      '/internal/chat-reports',
      '/internal/edufest-2026',
    ]);
    expect(mocks.feedbackStaff).toHaveBeenCalledOnce();
    expect(mocks.edufest).toHaveBeenCalledWith(ROOT_WORKSPACE_ID);
  });
});
