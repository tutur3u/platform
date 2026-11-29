import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import HiveRedirectPage from '../hive/page';
import MindBoardRedirectPage from './boards/[boardId]/page';
import MindRedirectPage from './page';

const { redirect } = vi.hoisted(() => ({
  redirect: vi.fn((url: string) => {
    throw new Error(url);
  }),
}));

vi.mock('server-only', () => ({}));
vi.mock('next/navigation', () => ({ redirect }));
vi.mock('next/server', () => ({ connection: async () => undefined }));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  isWorkspaceUuidLiteral: () => true,
}));
vi.mock('@/lib/feature-flags/server', () => ({
  isFeatureEnabled: async () => true,
}));

const wsId = 'bc081b10-5087-4a8e-a3aa-85bb8e6bce12';
const boardId = 'board-42';
const redirects = [
  {
    name: 'Mind',
    page: MindRedirectPage,
    legacy: `https://mind.tuturuuu.com/${wsId}`,
    mounted: `https://tuturuuu.com/worlds/mind/${wsId}`,
  },
  {
    name: 'Mind board',
    page: MindBoardRedirectPage,
    legacy: `https://mind.tuturuuu.com/${wsId}/boards/${boardId}`,
    mounted: `https://tuturuuu.com/worlds/mind/${wsId}/boards/${boardId}`,
  },
  {
    name: 'Hive',
    page: HiveRedirectPage,
    legacy: 'https://hive.tuturuuu.com',
    mounted: 'https://tuturuuu.com/worlds/labs',
  },
];

beforeEach(() => {
  vi.clearAllMocks();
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
  'keeps $name on its satellite while Worlds is pending',
  async ({ page, legacy }) => {
    await expect(
      page({ params: Promise.resolve({ wsId, boardId }) })
    ).rejects.toThrow(legacy);
    expect(redirect).toHaveBeenCalledExactlyOnceWith(legacy);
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
