import { expect, it, vi } from 'vitest';
import type { MeetCallRouteAccess } from '../../call/server/room-service';
import { requireRoomMiraAuthority } from './room-mira-authority';

const settings = vi.hoisted(() => vi.fn());

vi.mock('server-only', () => ({}));
vi.mock('../../call/lib/call-access', () => ({
  MeetCallAccessError: class extends Error {
    constructor(
      public status: number,
      message: string,
      public code?: string
    ) {
      super(message);
    }
  },
}));
vi.mock('../../call/server/room-service', () => ({}));
vi.mock('../../meeting-ai/server/workspace-gate', () => ({
  meetAiGateEnv: async () => ({ GOOGLE_GENERATIVE_AI_API_KEY: 'test' }),
}));
vi.mock('../../workspace-settings/server', () => ({
  readWorkspaceMeetSettings: settings,
}));
vi.mock('./account-confirmation', () => ({}));
vi.mock('./mira-billing', () => ({}));
vi.mock('./workspace-acceptance', () => ({}));
vi.mock('./refusals', () => ({}));
vi.mock('./demo-authority', () => ({
  readMiraDemoAuthority: async () => ({ allowed: true }),
}));

const access = {
  user: { id: 'requester' },
  meeting: { id: 'meeting', ws_id: 'workspace' },
} as MeetCallRouteAccess;

it('refuses an explicitly disabled Room Mira toggle without asking for terms', async () => {
  settings.mockResolvedValueOnce({ roomMiraEnabled: false });
  await expect(requireRoomMiraAuthority(access)).rejects.toMatchObject({
    status: 403,
    code: 'room_mira_disabled',
  });
});

it('keeps Room Mira closed when Meeting defaults cannot be read', async () => {
  settings.mockRejectedValueOnce(new Error('settings unavailable'));
  await expect(requireRoomMiraAuthority(access)).rejects.toMatchObject({
    status: 503,
    code: 'temporary_error_retry',
  });
});
