import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import HivePage from '../hive/page';
import MindBoardPage from './boards/[boardId]/page';
import MindPage from './page';

const { redirect, isFeatureEnabled } = vi.hoisted(() => ({
  isFeatureEnabled: vi.fn(),
  redirect: vi.fn((url: string) => {
    throw new Error(url);
  }),
}));

vi.mock('./mind-recovery', () => ({ MindRecovery: () => null }));
vi.mock('next-intl/server', () => ({
  getTranslations: async () => (key: string) => key,
}));
vi.mock('server-only', () => ({}));
vi.mock('next/navigation', () => ({ redirect }));
vi.mock('next/server', () => ({ connection: async () => undefined }));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  isWorkspaceUuidLiteral: () => true,
}));
vi.mock('@/lib/feature-flags/server', () => ({
  isFeatureEnabled,
}));

const wsId = 'bc081b10-5087-4a8e-a3aa-85bb8e6bce12';
const boardId = 'board-42';
const redirects = [
  {
    name: 'Mind',
    page: MindPage,
    mounted: `https://tuturuuu.com/worlds/mind/${wsId}`,
  },
  {
    name: 'Mind board',
    page: MindBoardPage,
    mounted: `https://tuturuuu.com/worlds/mind/${wsId}/boards/${boardId}`,
  },
  {
    name: 'Hive',
    page: HivePage,
    mounted: 'https://tuturuuu.com/worlds/labs',
  },
];

beforeEach(() => {
  vi.clearAllMocks();
  isFeatureEnabled.mockResolvedValue(true);
  vi.stubEnv('NODE_ENV', 'production');
  for (const key of [
    'HIVE_APP_URL',
    'MIND_APP_URL',
    'NEXT_PUBLIC_HIVE_APP_URL',
    'NEXT_PUBLIC_MIND_APP_URL',
    'NEXT_PUBLIC_TUTURUUU_ACTIVE_APP_MOUNTS',
    'NEXT_PUBLIC_WORLDS_APP_URL',
    'WORLDS_CONSOLIDATION_URL',
  ]) {
    vi.stubEnv(key, '');
  }
});

afterEach(() => vi.unstubAllEnvs());

it.each(redirects)(
  'keeps $name in Web while Worlds is pending',
  async ({ name, page }) => {
    const result = await page({ params: Promise.resolve({ wsId, boardId }) });
    expect(redirect).not.toHaveBeenCalled();
    if (name === 'Hive') {
      expect(result.props.children).toBe('hiveUnavailable');
    } else {
      expect(result.props).toEqual(
        name === 'Mind' ? { wsId } : { wsId, boardId }
      );
    }
  }
);

it.each(redirects)(
  'keeps $name in Web when the mount is active but the workspace flag is off',
  async ({ page }) => {
    vi.stubEnv('NEXT_PUBLIC_TUTURUUU_ACTIVE_APP_MOUNTS', 'worlds');
    isFeatureEnabled.mockResolvedValue(false);
    await page({ params: Promise.resolve({ wsId, boardId }) });
    expect(isFeatureEnabled).toHaveBeenCalledWith('worlds_consolidation', {
      workspaceId: wsId,
    });
    expect(redirect).not.toHaveBeenCalled();
  }
);

it.each(redirects)(
  'redirects $name to the active Worlds apex mount',
  async ({ page, mounted }) => {
    vi.stubEnv('NEXT_PUBLIC_TUTURUUU_ACTIVE_APP_MOUNTS', 'worlds');
    await expect(
      page({ params: Promise.resolve({ wsId, boardId }) })
    ).rejects.toThrow(mounted);
    expect(redirect).toHaveBeenCalledExactlyOnceWith(mounted);
  }
);
