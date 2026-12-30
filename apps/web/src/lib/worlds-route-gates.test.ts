import { createClient } from '@supabase/supabase-js';
import { edufestHall } from '@tuturuuu/worlds/edufest-hall';
import { resolveCanonicalWorldsPath } from '@tuturuuu/worlds';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import HiveRedirectPage from '@/app/[locale]/(dashboard)/[wsId]/hive/page';
import MindBoardRedirectPage from '@/app/[locale]/(dashboard)/[wsId]/mind/boards/[boardId]/page';
import MindRedirectPage from '@/app/[locale]/(dashboard)/[wsId]/mind/page';
import {
  GET as getDraft,
  PUT as putDraft,
} from '@/app/api/v1/workspaces/[wsId]/worlds/draft/route';
import { POST as postGeneration } from '@/app/api/v1/workspaces/[wsId]/worlds/generation/route';
import { isWorldsConsolidationActive } from './worlds-consolidation-flag';

const mocks = vi.hoisted(() => ({
  redirect: vi.fn((url: string) => {
    throw new Error(`REDIRECT:${url}`);
  }),
  isFeatureEnabled: vi.fn(),
  normalizeWorkspaceId: vi.fn(),
  getPermissions: vi.fn(),
  createAdminClient: vi.fn(),
  createClient: vi.fn(),
  authenticate: vi.fn(),
  generateWorldDraft: vi.fn(),
  lookupAiDataConsent: vi.fn(),
  transport: vi.fn(),
}));

vi.mock('@/app/[locale]/(dashboard)/[wsId]/mind/mind-recovery', () => ({
  MindRecovery: () => null,
}));
vi.mock('next-intl/server', () => ({
  getTranslations: async () => (key: string) => key,
}));
vi.mock('server-only', () => ({}));
vi.mock('next/navigation', () => ({ redirect: mocks.redirect }));
vi.mock('next/server', () => ({ connection: async () => undefined }));
vi.mock('@/lib/feature-flags/server', () => ({
  isFeatureEnabled: mocks.isFeatureEnabled,
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  isWorkspaceUuidLiteral: (value: string) => value === WORKSPACE_ID,
  normalizeWorkspaceId: mocks.normalizeWorkspaceId,
  getPermissions: mocks.getPermissions,
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: mocks.createAdminClient,
  createClient: mocks.createClient,
}));
vi.mock('@tuturuuu/supabase/next/auth-session-user', () => ({
  resolveAuthenticatedSessionUser: mocks.authenticate,
}));
vi.mock('@/lib/worlds/generation/runtime', () => ({
  generateWorldDraft: mocks.generateWorldDraft,
}));
vi.mock('@tuturuuu/utils/ai-data-consent-store', () => ({
  AI_DATA_CONSENT_POLICY_VERSION: 'synthetic-policy',
  lookupAiDataConsent: mocks.lookupAiDataConsent,
}));

const WORKSPACE_ID = 'bc081b10-5087-4a8e-a3aa-85bb8e6bce12';
const BOARD_ID = 'board-42';
const WORLD_ID = '35eaaf0b-0704-4cb6-878b-1fd5d18f72ba';
const REQUEST_ID = '0a95f426-4d77-4467-95db-e3acae934d36';
const DRAFT_URL = `https://tuturuuu.com/api/v1/workspaces/${WORKSPACE_ID}/worlds/draft`;
const GEN_URL = `https://tuturuuu.com/api/v1/workspaces/${WORKSPACE_ID}/worlds/generation`;

const redirectPages = [
  {
    name: 'Mind dashboard',
    page: MindRedirectPage,
    fallback: { wsId: WORKSPACE_ID },
    mounted: `https://tuturuuu.com/worlds/mind/${WORKSPACE_ID}`,
  },
  {
    name: 'Mind board dashboard',
    page: MindBoardRedirectPage,
    fallback: { wsId: WORKSPACE_ID, boardId: BOARD_ID },
    mounted: `https://tuturuuu.com/worlds/mind/${WORKSPACE_ID}/boards/${BOARD_ID}`,
  },
  {
    name: 'Hive dashboard',
    page: HiveRedirectPage,
    fallback: { children: 'hiveUnavailable' },
    mounted: 'https://tuturuuu.com/worlds/labs',
  },
];

beforeEach(() => {
  vi.resetAllMocks();
  mocks.redirect.mockImplementation((url: string) => {
    throw new Error(`REDIRECT:${url}`);
  });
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
  mocks.createAdminClient.mockResolvedValue(
    createClient('https://database.test', 'test-key', {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { fetch: mocks.transport },
    })
  );
  mocks.transport.mockResolvedValue(Response.json([]));
  mocks.generateWorldDraft.mockResolvedValue({ status: 'ok', draft: {} });
  mocks.lookupAiDataConsent.mockResolvedValue(true);
});

afterEach(() => vi.unstubAllEnvs());

describe('Web Worlds consolidation redirect gates', () => {
  it.each(redirectPages)(
    'keeps $name in the dashboard when worlds_consolidation flag is off even on active mount',
    async ({ page, fallback }) => {
      vi.stubEnv('NEXT_PUBLIC_TUTURUUU_ACTIVE_APP_MOUNTS', 'worlds');
      mocks.isFeatureEnabled.mockResolvedValue(false);

      await expect(isWorldsConsolidationActive(WORKSPACE_ID)).resolves.toBe(
        false
      );
      await expect(
        page({
          params: Promise.resolve({ wsId: WORKSPACE_ID, boardId: BOARD_ID }),
        })
      ).resolves.toMatchObject({ props: fallback });
      expect(mocks.redirect).not.toHaveBeenCalled();
    }
  );

  it.each(redirectPages)(
    'keeps $name in the dashboard when flag is on but Worlds mount is inactive',
    async ({ page, fallback }) => {
      mocks.isFeatureEnabled.mockResolvedValue(true);

      await expect(isWorldsConsolidationActive(WORKSPACE_ID)).resolves.toBe(
        false
      );
      expect(mocks.isFeatureEnabled).not.toHaveBeenCalled();
      await expect(
        page({
          params: Promise.resolve({ wsId: WORKSPACE_ID, boardId: BOARD_ID }),
        })
      ).resolves.toMatchObject({ props: fallback });
      expect(mocks.redirect).not.toHaveBeenCalled();
    }
  );

  it.each(redirectPages)(
    'routes $name to canonical Worlds path when flag and mount are both enabled',
    async ({ page, mounted }) => {
      vi.stubEnv('NEXT_PUBLIC_TUTURUUU_ACTIVE_APP_MOUNTS', 'worlds');
      mocks.isFeatureEnabled.mockResolvedValue(true);

      await expect(
        page({
          params: Promise.resolve({ wsId: WORKSPACE_ID, boardId: BOARD_ID }),
        })
      ).rejects.toThrow(`REDIRECT:${mounted}`);
      expect(mocks.redirect).toHaveBeenCalledExactlyOnceWith(mounted);

      const { pathname } = new URL(mounted);
      expect(resolveCanonicalWorldsPath(pathname)).toBe(pathname);
    }
  );
});

describe('Web Worlds workspace API actor gating', () => {
  type ActorCase = {
    label: string;
    user: {
      id: string;
      email?: string;
      email_confirmed_at?: string;
      identities?: { provider: string }[];
    } | null;
    permissions: {
      wsId: string;
      containsPermission: (permission: string) => boolean;
    } | null;
    expectedStatus: 200 | 403;
  };

  const actorMatrix: ActorCase[] = [
    {
      label: 'anonymous',
      user: null,
      permissions: null,
      expectedStatus: 403,
    },
    {
      label: 'signed-in non-member',
      user: { id: 'user-outsider', email: 'outsider@example.com' },
      permissions: null,
      expectedStatus: 403,
    },
    {
      label: 'member without manage_workspace_settings',
      user: { id: 'user-member', email: 'member@example.com' },
      permissions: { wsId: WORKSPACE_ID, containsPermission: () => false },
      expectedStatus: 403,
    },
    {
      label: 'staff without workspace manage_workspace_settings',
      user: {
        id: 'user-staff',
        email: 'staff@tuturuuu.com',
        email_confirmed_at: '2026-01-01T00:00:00Z',
        identities: [{ provider: 'email' }],
      },
      permissions: { wsId: WORKSPACE_ID, containsPermission: () => false },
      expectedStatus: 403,
    },
    {
      label: 'verified staff admin with manage_workspace_settings',
      user: {
        id: 'user-admin',
        email: 'admin@tuturuuu.com',
        email_confirmed_at: '2026-01-01T00:00:00Z',
        identities: [{ provider: 'email' }],
      },
      permissions: {
        wsId: WORKSPACE_ID,
        containsPermission: (permission) =>
          permission === 'manage_workspace_settings',
      },
      expectedStatus: 200,
    },
  ];

  const context = { params: Promise.resolve({ wsId: WORKSPACE_ID }) };
  const booth = edufestHall.objects[0]!;

  it.each(actorMatrix)(
    'enforces $expectedStatus on draft GET/PUT and generation POST for $label',
    async ({ user, permissions, expectedStatus }) => {
      mocks.authenticate.mockResolvedValue({ user });
      mocks.getPermissions.mockResolvedValue(permissions);
      mocks.transport
        .mockResolvedValueOnce(Response.json([]))
        .mockResolvedValueOnce(Response.json([{ revision: 1 }]));

      const getRes = await getDraft(new Request(DRAFT_URL), context);
      expect(getRes.status).toBe(expectedStatus);
      expect(getRes.headers.get('cache-control')).toBe('private, no-store');

      const putRes = await putDraft(
        new Request(DRAFT_URL, {
          method: 'PUT',
          body: JSON.stringify({
            revision: 0,
            geometry: [{ ...booth, x: 10 }],
          }),
        }),
        context
      );
      expect(putRes.status).toBe(expectedStatus);
      expect(putRes.headers.get('cache-control')).toBe('private, no-store');

      const genRes = await postGeneration(
        new Request(GEN_URL, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            worldId: WORLD_ID,
            requestId: REQUEST_ID,
            instruction: 'Add a stage',
          }),
        }),
        context
      );
      expect(genRes.status).toBe(expectedStatus);
      expect(genRes.headers.get('cache-control')).toBe('private, no-store');

      if (expectedStatus === 403) {
        expect(await getRes.json()).toEqual({ status: 'forbidden' });
        expect(await putRes.json()).toEqual({ status: 'forbidden' });
        expect(await genRes.json()).toEqual({ status: 'forbidden' });
        expect(mocks.createAdminClient).not.toHaveBeenCalled();
        expect(mocks.generateWorldDraft).not.toHaveBeenCalled();
      } else {
        expect(mocks.createAdminClient).toHaveBeenCalledTimes(2);
        expect(mocks.generateWorldDraft).toHaveBeenCalledTimes(1);
      }
    }
  );
});
