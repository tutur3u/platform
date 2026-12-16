// @vitest-environment node
import {
  getLaunchableApp,
  resolveLaunchableAppUrl,
} from '@tuturuuu/utils/launchable-apps';
import { afterEach, describe, expect, it, vi } from 'vitest';
import enMessages from '../../../../../messages/en.json';
import viMessages from '../../../../../messages/vi.json';
import { WorkspaceNavigationLinks } from './navigation';

const wsId = '33333333-3333-4333-8333-333333333333';
const personalOrWsId = 'workspace';

const mocks = vi.hoisted(() => ({
  permissions: vi.fn(),
  guestShares: vi.fn(),
}));

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createClient: async () => ({}),
  createAdminClient: async () => ({}),
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getPermissions: mocks.permissions,
  getSecrets: async () => [
    { name: 'ENABLE_SLIDES', value: 'true' },
    { name: 'ENABLE_SHEETS', value: 'true' },
  ],
}));
vi.mock('next-intl/server', () => ({
  getTranslations: async () => (key: string) => key,
}));
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('not_found');
  },
}));
vi.mock('@tuturuuu/tasks-api/server/board-access', () => ({
  loadTaskBoardGuestSharesForWorkspace: mocks.guestShares,
  summarizeTaskBoardGuestShares: (shares: unknown[]) => ({
    boardCount: shares.length,
  }),
}));

const user = {
  id: '11111111-1111-4111-8111-111111111111',
  email: 'member@example.com',
};

afterEach(() => {
  vi.resetAllMocks();
  vi.unstubAllEnvs();
});

describe('Office apps (Slides and Sheets) with minimal sidebar', () => {
  it('omits slides and sheets from the main dashboard sidebar', async () => {
    mocks.permissions.mockResolvedValue({ withoutPermission: () => false });
    mocks.guestShares.mockResolvedValue([]);

    const links = await WorkspaceNavigationLinks({
      wsId,
      personalOrWsId,
      isPersonal: false,
      isTuturuuuUser: false,
      user,
    });

    expect(links.map((link) => link.id)).toEqual(['dashboard', 'mira']);
  });

  it('omits Office links for task-board guest viewers without workspace permissions', async () => {
    mocks.permissions.mockResolvedValue(null);
    mocks.guestShares.mockResolvedValue([{ id: '1' }]);

    const guestLinks = await WorkspaceNavigationLinks({
      wsId,
      personalOrWsId,
      isPersonal: false,
      isTuturuuuUser: false,
      user,
    });

    expect(guestLinks.map((link) => link.id)).toEqual(['tasks']);
  });

  it('keeps Slides and Sheets launchable through the app switcher with en/vi titles', () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('NEXT_PUBLIC_TUTURUUU_ACTIVE_APP_MOUNTS', '');

    const slides = getLaunchableApp('slides');
    const sheets = getLaunchableApp('sheets');
    expect(slides?.category).toBe('office');
    expect(sheets?.category).toBe('office');

    expect(
      resolveLaunchableAppUrl({
        app: slides!,
        environment: 'production',
        workspace: { id: wsId, personal: false },
      })
    ).toBe(`https://tuturuuu.com/${wsId}/office/slides`);
    expect(
      resolveLaunchableAppUrl({
        app: sheets!,
        environment: 'production',
        workspace: { id: wsId, personal: false },
      })
    ).toBe(`https://tuturuuu.com/${wsId}/office/sheets`);

    expect(
      enMessages['office-workspace'].slides.title.trim().length
    ).toBeGreaterThan(0);
    expect(
      enMessages['office-workspace'].sheet.title.trim().length
    ).toBeGreaterThan(0);
    expect(
      viMessages['office-workspace'].slides.title.trim().length
    ).toBeGreaterThan(0);
    expect(
      viMessages['office-workspace'].sheet.title.trim().length
    ).toBeGreaterThan(0);
  });
});
