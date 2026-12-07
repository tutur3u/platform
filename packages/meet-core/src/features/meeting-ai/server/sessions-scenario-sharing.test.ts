import { beforeEach, describe, expect, it, vi } from 'vitest';

type Mode = 'dedicated' | 'activity' | null;
const mocks = vi.hoisted(() => ({ access: vi.fn(), readPolicy: vi.fn() }));
vi.mock('server-only', () => ({}));
vi.mock('@opennextjs/cloudflare', () => ({ getCloudflareContext: vi.fn() }));
vi.mock('@tuturuuu/satellite/auth', () => ({}));
vi.mock('@tuturuuu/supabase/next/server', () => ({}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({}));
vi.mock('@tuturuuu/ai/meetings/gemini', () => ({
  meetNotesSchema: { parse: (value: unknown) => value },
}));
vi.mock('./access', async (original) => ({
  ...(await original<object>()),
  meetAiAccess: mocks.access,
}));
vi.mock('./room-access', () => ({ readMeetingRoomPolicy: mocks.readPolicy }));

import { assertScenarioSharingChange } from '../../../scenario/sharing-policy';
import { MeetAiError } from './access';
import { changeMeetAi } from './sessions';

const id = '00000000-0000-4000-8000-000000000001';
const params = { params: Promise.resolve({ wsId: id, meetingId: id }) };
const share = (body: object) =>
  changeMeetAi(
    new Request('https://meet.test/api', {
      method: 'POST',
      body: JSON.stringify({ action: 'sharing', ...body }),
    }),
    params
  );
function meeting(scenarioMode: Mode) {
  mocks.access.mockResolvedValue({
    meetingId: id,
    wsId: id,
    user: { id },
    canManage: true,
    checkAvailability: async () => undefined,
    scenarioMode,
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  // The real room policy applies the scenario refusal before any write.
  mocks.readPolicy.mockImplementation(
    async (input: { scenarioSessionMode?: Mode }, settings: object) => {
      assertScenarioSharingChange(input.scenarioSessionMode ?? null, settings);
      return { canReadNotes: true, ended: false };
    }
  );
});

describe('Meet AI notes sharing in scenario sessions', () => {
  it.each([
    ['activity', { shareNotes: true }],
    ['activity', { shareNotesAfterMeeting: true }],
    ['dedicated', { shareNotes: true }],
    ['dedicated', { shareNotesAfterMeeting: true }],
  ] as const)(
    'refuses turning sharing on in %s mode',
    async (mode, settings) => {
      meeting(mode);
      const refusal = await share(settings).catch((error) => error);
      expect(refusal).toBeInstanceOf(MeetAiError);
      expect(refusal).toMatchObject({
        status: 403,
        code: 'MEET_SCENARIO_SHARING_REFUSED',
      });
      expect(mocks.readPolicy).toHaveBeenCalledWith(
        expect.objectContaining({ scenarioSessionMode: mode, isHost: true }),
        expect.objectContaining(settings)
      );
    }
  );

  it.each(['activity', 'dedicated'] as const)(
    'lets the host turn sharing off in %s mode',
    async (mode) => {
      meeting(mode);
      await expect(
        share({ shareNotes: false, shareNotesAfterMeeting: false })
      ).resolves.toEqual({ updated: true });
    }
  );

  it('lets an ordinary meeting turn sharing on', async () => {
    meeting(null);
    await expect(share({ shareNotes: true })).resolves.toEqual({
      updated: true,
    });
  });

  it('passes other room policy failures through unchanged', async () => {
    meeting(null);
    mocks.readPolicy.mockRejectedValue(
      new Error('meet_room_policy_unavailable')
    );
    await expect(share({ shareNotes: true })).rejects.toThrow(
      'meet_room_policy_unavailable'
    );
  });
});
