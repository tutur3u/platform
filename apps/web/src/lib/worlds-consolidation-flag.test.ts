import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { isWorldsConsolidationActive } from './worlds-consolidation-flag';

const { isFeatureEnabled, normalizeWorkspaceId } = vi.hoisted(() => ({
  isFeatureEnabled: vi.fn(),
  normalizeWorkspaceId: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  isWorkspaceUuidLiteral: (value: string) => value === workspaceId,
  normalizeWorkspaceId,
}));
vi.mock('@/lib/feature-flags/server', () => ({ isFeatureEnabled }));

const workspaceId = 'bc081b10-5087-4a8e-a3aa-85bb8e6bce12';

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv('NODE_ENV', 'production');
  vi.stubEnv('NEXT_PUBLIC_TUTURUUU_ACTIVE_APP_MOUNTS', '');
  vi.stubEnv('WORLDS_CONSOLIDATION_URL', '');
  vi.stubEnv('NEXT_PUBLIC_WORLDS_APP_URL', '');
  isFeatureEnabled.mockResolvedValue(true);
});

afterEach(() => vi.unstubAllEnvs());

it('stays closed before the Worlds mount is active even with the flag enabled', async () => {
  await expect(isWorldsConsolidationActive(workspaceId)).resolves.toBe(false);
  expect(isFeatureEnabled).not.toHaveBeenCalled();
});

it('evaluates the flag for a normalized workspace with an active mount', async () => {
  vi.stubEnv('NEXT_PUBLIC_TUTURUUU_ACTIVE_APP_MOUNTS', 'worlds');
  normalizeWorkspaceId.mockResolvedValue(workspaceId);

  await expect(isWorldsConsolidationActive('personal')).resolves.toBe(true);
  expect(normalizeWorkspaceId).toHaveBeenCalledWith('personal');
  expect(isFeatureEnabled).toHaveBeenCalledWith('worlds_consolidation', {
    workspaceId,
  });
});

it('allows the flag to activate a validated explicit destination', async () => {
  vi.stubEnv('WORLDS_CONSOLIDATION_URL', 'https://tuturuuu.com/worlds');
  await expect(isWorldsConsolidationActive(workspaceId)).resolves.toBe(true);
  expect(normalizeWorkspaceId).not.toHaveBeenCalled();
});

it('stays closed with an off or unavailable flag even on the active mount', async () => {
  vi.stubEnv('NEXT_PUBLIC_TUTURUUU_ACTIVE_APP_MOUNTS', 'worlds');
  isFeatureEnabled.mockResolvedValueOnce(false);
  isFeatureEnabled.mockRejectedValueOnce(new Error('Flag unavailable'));
  await expect(isWorldsConsolidationActive(workspaceId)).resolves.toBe(false);
  await expect(isWorldsConsolidationActive(workspaceId)).resolves.toBe(false);
});
