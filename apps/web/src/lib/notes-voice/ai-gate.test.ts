import { beforeEach, expect, it, vi } from 'vitest';

const f = vi.hoisted(() => ({ env: vi.fn(), acceptance: vi.fn() }));
vi.mock('server-only', () => ({}));
vi.mock(
  '@tuturuuu/meet-core/features/meeting-ai/server/workspace-gate',
  () => ({
    readStoredMeetAiWorkspaceAcceptance: f.acceptance,
    meetAiWorkerEnv: f.env,
  })
);

import { assertNotesVoiceAiEnabled } from './ai-gate';

const workspaceId = '00000000-0000-4000-8000-000000000001';
beforeEach(() => {
  vi.resetAllMocks();
  f.env.mockResolvedValue({
    MEET_AI_DISABLED: 'false',
    MEET_AI_PROTECTED_WORKSPACE_IDS: '00000000-0000-4000-8000-000000000002',
  });
});
it.each(['missing', 'unreadable'])(
  'denies saved voice notes with %s workspace acceptance',
  async (state) => {
    f.acceptance.mockResolvedValue(state);
    await expect(assertNotesVoiceAiEnabled(workspaceId)).rejects.toMatchObject({
      status: 403,
      code: 'notes_voice_ai_disabled',
    });
  }
);
it('allows accepted workspaces through operator controls', async () => {
  f.acceptance.mockResolvedValue('accepted');
  await expect(assertNotesVoiceAiEnabled(workspaceId)).resolves.toBeUndefined();
  await expect(
    assertNotesVoiceAiEnabled('00000000-0000-4000-8000-000000000002')
  ).rejects.toMatchObject({ status: 403 });
});
