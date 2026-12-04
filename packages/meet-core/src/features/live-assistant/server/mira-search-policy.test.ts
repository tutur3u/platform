import { beforeEach, expect, it, vi } from 'vitest';

const f = vi.hoisted(() => ({
  allows: vi.fn(),
  admin: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: f.admin,
}));
vi.mock('@tuturuuu/ai/tools/workspace-search-policy', () => ({
  workspaceAllowsGoogleSearch: f.allows,
}));

import {
  miraSearchAllowedForWorkspaces,
  privateLiveWebSearch,
} from './mira-search-policy';

const MEETING = '00000000-0000-4000-8000-0000000000a1';
const PAYER = '00000000-0000-4000-8000-0000000000b1';
const session = (extra: Partial<Parameters<typeof privateLiveWebSearch>[0]>) =>
  privateLiveWebSearch({
    mode: 'personal',
    workspaceKey: false,
    searchEnabled: true,
    meetingWorkspaceId: MEETING,
    billingWorkspaceId: PAYER,
    ...extra,
  });

beforeEach(() => {
  vi.clearAllMocks();
  f.admin.mockResolvedValue({});
  f.allows.mockResolvedValue(true);
});

it('lets a private voice session search when both workspaces allow it', async () => {
  await expect(session({})).resolves.toBe(true);
  expect(f.allows.mock.calls.map(([, id]) => id).sort()).toEqual(
    [MEETING, PAYER].sort()
  );
});

it.each([MEETING, PAYER])(
  'withholds Search when workspace %s turned it off',
  async (off) => {
    f.allows.mockImplementation(async (_admin, id: string) => id !== off);
    await expect(session({})).resolves.toBe(false);
  }
);

it('never searches for a workspace-key (BYOK) session', async () => {
  await expect(session({ workspaceKey: true })).resolves.toBe(false);
  expect(f.allows).not.toHaveBeenCalled();
});

it('never searches for room voice or with the kill switch set', async () => {
  await expect(session({ mode: 'room' })).resolves.toBe(false);
  await expect(session({ searchEnabled: false })).resolves.toBe(false);
  expect(f.allows).not.toHaveBeenCalled();
});

it('withholds Search when the settings cannot be read', async () => {
  f.admin.mockRejectedValue(new Error('unavailable'));
  await expect(miraSearchAllowedForWorkspaces([MEETING])).resolves.toBe(false);
  await expect(miraSearchAllowedForWorkspaces([])).resolves.toBe(false);
});
