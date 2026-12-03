import { beforeEach, expect, it, vi } from 'vitest';
import type { SavedSession } from './session-state';
import type { LiveEnvironment } from './storage';

const f = vi.hoisted(() => ({
  database: vi.fn(),
  authUser: vi.fn(),
  room: vi.fn(),
}));
vi.mock('./room', () => ({ liveRoomCommand: f.room }));
vi.mock('./storage', () => ({
  liveAuthUser: f.authUser,
  liveDatabase: f.database,
}));

import { requireCurrentLiveDemoAuthority } from './private-grant';

const guestId = '00000000-0000-4000-8000-000000000001';
const workspaceId = '00000000-0000-4000-8000-000000000002';
const ownerId = '00000000-0000-4000-8000-000000000005';
const customerId = '00000000-0000-4000-8000-000000000006';
const env = {
  MEET_AI_DISABLED: 'false',
  MEET_AI_PROTECTED_WORKSPACE_IDS: '00000000-0000-4000-8000-0000000000ee',
} as LiveEnvironment;
const confirmed = {
  email_confirmed_at: '2026-01-01T00:00:00Z',
  identities: [{ provider: 'email' }],
};
const guest = { id: guestId, email: 'guest@example.com', ...confirmed };
const saved = {
  claims: {
    ownerId: guestId,
    meetingId: '00000000-0000-4000-8000-000000000003',
    sessionId: '00000000-0000-4000-8000-000000000004',
    app: 'meet',
    mode: 'personal',
    inputSource: 'private-microphone',
    workspaceAuthority: 'workspace-admin',
    consentVersion: 'private-v1',
    consentRevision: 1,
    billingWorkspaceId: workspaceId,
  },
  identity: { workspaceId },
  billing: {},
} as unknown as SavedSession;

function world(input: {
  tier: string;
  ownerEmail: string;
  transfers?: { previous_creator_id: string }[];
}) {
  f.authUser.mockImplementation(async (_env, id: string) =>
    id === ownerId
      ? { id: ownerId, email: input.ownerEmail, ...confirmed }
      : id === customerId
        ? { id: customerId, email: 'customer@example.com', ...confirmed }
        : guest
  );
  f.database.mockImplementation(async (_env, path: string) => {
    if (path.startsWith('workspace_members?')) return [];
    if (path.startsWith('workspace_ownership_transfers?'))
      return input.transfers ?? [];
    if (path === 'rpc/_resolve_workspace_tier') return input.tier;
    if (path.startsWith('workspaces?'))
      return [
        {
          id: workspaceId,
          creator_id: ownerId,
          personal: false,
          deleted: false,
        },
      ];
    if (path.startsWith('workspace_mira_audience_attestations?'))
      return [
        {
          ws_id: workspaceId,
          attested_by: ownerId,
          audience: 'adults-only',
          terms_version: '2026-11-29',
          attested_at: '2026-11-20T00:00:00Z',
        },
      ];
    return [];
  });
}

beforeEach(() => vi.resetAllMocks());

it('admits a non-member guest of a Pro workspace', async () => {
  world({ tier: 'PRO', ownerEmail: 'owner@example.com' });
  await expect(
    requireCurrentLiveDemoAuthority(env, saved)
  ).resolves.toBeUndefined();
});

it('admits a non-member guest of a free workspace created by staff', async () => {
  world({ tier: 'FREE', ownerEmail: 'owner@tuturuuu.com' });
  await expect(
    requireCurrentLiveDemoAuthority(env, saved)
  ).resolves.toBeUndefined();
});

it('refuses a free customer workspace and one only transferred to staff', async () => {
  world({ tier: 'FREE', ownerEmail: 'owner@example.com' });
  await expect(requireCurrentLiveDemoAuthority(env, saved)).rejects.toThrow();
  world({
    tier: 'FREE',
    ownerEmail: 'owner@tuturuuu.com',
    transfers: [{ previous_creator_id: customerId }],
  });
  await expect(requireCurrentLiveDemoAuthority(env, saved)).rejects.toThrow();
});
