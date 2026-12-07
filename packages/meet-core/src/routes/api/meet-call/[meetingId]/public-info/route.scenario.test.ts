import { beforeEach, describe, expect, it, vi } from 'vitest';

type Mode = 'dedicated' | 'activity' | null;
const f = vi.hoisted(() => ({
  access: {
    user: { id: 'host-1' },
    isHost: true,
    scenarioRoom: false,
    scenarioSessionMode: null as 'dedicated' | 'activity' | null,
    meeting: { id: 'meeting-1', ws_id: 'ws-1', name: 'Room', time: null },
  },
  readPolicy: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('next/server', () => ({ connection: async () => undefined }));
vi.mock('@tuturuuu/meet-core/features/call/lib/call-access', () => ({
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
vi.mock('@tuturuuu/meet-core/features/meeting-ai/server/room-access', () => ({
  readMeetingRoomPolicy: f.readPolicy,
}));
vi.mock('@tuturuuu/meet-core/features/call/server/room-service', () => ({
  roomRoute: async (
    _request: Request,
    _meetingId: string,
    work: (access: typeof f.access) => Promise<unknown>
  ) => {
    try {
      return Response.json(await work(f.access));
    } catch (error) {
      const problem = error as { status?: number; code?: string };
      return Response.json(
        { code: problem.code },
        { status: problem.status ?? 500 }
      );
    }
  },
}));

import { assertScenarioSharingChange } from '@tuturuuu/meet-core/scenario/sharing-policy';
import { PATCH } from './route';

const params = Promise.resolve({ meetingId: 'meeting-1' });
const patch = (publicLinkPreview: boolean) =>
  PATCH(
    new Request('https://meet.test/api/meet-call/meeting-1/public-info', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ publicLinkPreview }),
    }),
    { params }
  );
function room(mode: Mode, isHost = true) {
  f.access.scenarioSessionMode = mode;
  f.access.scenarioRoom = mode === 'dedicated';
  f.access.isHost = isHost;
}

beforeEach(() => {
  vi.clearAllMocks();
  room(null);
  // The real room policy applies the scenario refusal before any write.
  f.readPolicy.mockImplementation(
    async (
      input: { scenarioSessionMode?: Mode },
      settings?: { publicLinkPreview?: boolean }
    ) => {
      assertScenarioSharingChange(input.scenarioSessionMode ?? null, settings);
      return { ended: false, settings };
    }
  );
});

describe('public preview in scenario sessions', () => {
  it('refuses turning the preview on in activity mode with a distinct code', async () => {
    room('activity');
    const response = await patch(true);
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({
      code: 'MEET_SCENARIO_SHARING_REFUSED',
    });
    expect(f.readPolicy).toHaveBeenCalledWith(
      expect.objectContaining({ scenarioSessionMode: 'activity' }),
      { publicLinkPreview: true }
    );
  });

  it('refuses turning the preview on in a dedicated room', async () => {
    room('dedicated');
    expect((await patch(true)).status).toBe(404);
    expect(f.readPolicy).not.toHaveBeenCalled();
  });

  it.each(['activity', 'dedicated'] as const)(
    'lets the host turn the preview off in %s mode',
    async (mode) => {
      room(mode);
      const response = await patch(false);
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({ publicLinkPreview: false });
      expect(f.readPolicy).toHaveBeenCalledWith(
        expect.objectContaining({ scenarioSessionMode: mode, isHost: true }),
        { publicLinkPreview: false }
      );
    }
  );

  it('still refuses a non-host turning the preview off in a dedicated room', async () => {
    room('dedicated', false);
    expect((await patch(false)).status).toBe(403);
    expect(f.readPolicy).not.toHaveBeenCalled();
  });

  it('lets an ordinary meeting turn the preview on', async () => {
    const response = await patch(true);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ publicLinkPreview: true });
  });
});
