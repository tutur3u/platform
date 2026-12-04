import {
  admitOrHold,
  createMeetRoomSnapshot,
  MIRA_ROOM_NOTICE_VERSION as version,
  meetRealtimeTokenPayloadSchema,
} from '@tuturuuu/realtime/meet';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  type RoomServiceState,
  roomService,
} from '../../../../../../../apps/meet-realtime/src/room-service';
import { applyLiveActivities } from '../../../../../../realtime/src/meet/live-activities';
import { meetRealtimeClientMessageSchema } from '../../../../../../realtime/src/meet/messages';
import { endMeetRoom } from '../../../../../../realtime/src/meet/room-ending';
import { EMPTY_ACTIVITIES } from '../../../../../../realtime/src/meet/live-activity-views';

const f = vi.hoisted(() => ({
  call: vi.fn(),
  generate: vi.fn(),
  checkConsent: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('../room-service', () => ({ callRoomService: f.call }));
vi.mock('../../lib/call-access', () => ({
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
vi.mock('./mira-activity-gate', () => ({
  requireSignedInAccess: (access: unknown) => access,
  runActivityMira: (
    access: unknown,
    run: (gate: unknown) => Promise<unknown>
  ) => run({ access, userId: alice, checkConsent: f.checkConsent }) as unknown,
}));
vi.mock('../meet-json-generation', () => ({ generateMeetJson: f.generate }));

import { analyzeMeetAssessment } from './mira-assessment-analysis';

const alice = '00000000-0000-4000-8000-0000000000a1';
const bob = '00000000-0000-4000-8000-0000000000b2';
const carol = '00000000-0000-4000-8000-0000000000c3';
const q1 = '00000000-0000-4000-8000-0000000000d4';
const meetingId = '00000000-0000-4000-8000-000000000002';
const model = {
  id: 'google/gemini-3.1-flash-lite',
  providerModelId: 'gemini-3.1-flash-lite',
  inputPricePerToken: 0.25 / 1e6,
  outputPricePerToken: 1.5 / 1e6,
  cacheReadPricePerToken: null,
  tieredPricing: false,
};
const token = (id: string, role: 'host' | 'speaker' = 'speaker') =>
  meetRealtimeTokenPayloadSchema.parse({
    exp: 2000000000,
    limits: {},
    meetingId,
    mode: 'call',
    role,
    roomId: 'room',
    scopes: ['meet:server'],
    userId: id,
    accountId: id,
    wsId: '00000000-0000-4000-8000-000000000003',
  });
const access = {
  user: { id: alice },
  isHost: true,
  meeting: { id: meetingId, ws_id: 'ws' },
} as never;
const report = JSON.stringify({
  summary: 'Most people understood.',
  items: [],
  misconceptions: [],
  followUps: [],
});
const providerReply = () =>
  new Response(
    JSON.stringify({
      candidates: [{}],
      usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 20 },
    }),
    { status: 200 }
  );

/** The room as one serialized authority, as in the room Durable Object. */
let room: RoomServiceState;
/** Runs between the provider sending and answering, inside the lease. */
let duringProvider: (() => void) | undefined;
function apply(id: string, command: unknown) {
  const result = roomService(
    room,
    token(id, id === alice ? 'host' : 'speaker'),
    command
  );
  room = result.state;
  if ((result.status ?? 200) >= 400)
    throw Object.assign(new Error('room refused'), {
      status: result.status,
      code: (result.body as { code?: string } | null)?.code,
    });
  return result.body;
}
const actions = () =>
  f.call.mock.calls.map(
    ([, command]) => (command as { action: string }).action
  );
const optOut = () =>
  apply(bob, {
    action: 'mira.room.choice',
    choice: 'off',
    version,
    acceptanceRevision: 1,
  });
/** `id` joins the room and turns room Mira on. */
function joinWithMiraOn(id: string) {
  room = admitOrHold(room, token(id), new Date().toISOString()).state;
  const staged = apply(id, {
    action: 'mira.room.choice',
    choice: 'on',
    version,
    acceptanceRevision: 1,
  }) as { pendingId?: string };
  apply(id, { action: 'mira.room.confirm', pendingId: staged.pendingId });
}
/** A learner submits or edits their written answer, as the room stores it. */
function submit(id: string, answer: string) {
  const result = applyLiveActivities(
    room,
    {
      message: meetRealtimeClientMessageSchema.parse({
        type: 'activity.command',
        command: { kind: 'assessment.submit', itemId: q1, answer },
      }),
      token: token(id),
      now: new Date().toISOString(),
    },
    { assessment: true }
  );
  if (!result) throw new Error('Expected an activity outcome');
  room = result.state;
}
const openAssessment = () => {
  room = {
    ...room,
    liveActivities: {
      ...room.liveActivities!,
      assessment: { ...room.liveActivities!.assessment, status: 'open' },
    },
  };
};
/** Past the room's pause between analyses. */
const afterCooldown = () => vi.setSystemTime(Date.now() + 61_000);
const prompts = () =>
  f.generate.mock.calls.map(
    ([, input]) => (input as { prompt: string }).prompt
  );

/** generateMeetJson as the shared credit path runs it, guard included. */
async function generate(
  _actor: unknown,
  input: {
    acceptAnswer: (text: string) => Promise<void>;
    guardProvider?: (
      upstream: typeof fetch,
      model: unknown
    ) => { fetch: typeof fetch; withdrawn: () => Error | undefined };
  },
  text = report
) {
  const upstream = vi.fn(async () => {
    duringProvider?.();
    return providerReply();
  });
  const guard = input.guardProvider?.(upstream as never, model);
  try {
    await (guard?.fetch ?? upstream)('https://provider.test/x', {
      method: 'POST',
    });
  } catch (error) {
    throw guard?.withdrawn() ?? error;
  }
  await input.acceptAnswer(text);
  return { result: { text } };
}

afterEach(() => {
  vi.useRealTimers();
});

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.resetAllMocks();
  duringProvider = undefined;
  f.checkConsent.mockResolvedValue(undefined);
  f.generate.mockImplementation(generate);
  f.call.mockImplementation(async (_access, command) => apply(alice, command));
  room = createMeetRoomSnapshot();
  const joinedAt = new Date().toISOString();
  for (const id of [alice, bob])
    room = admitOrHold(room, token(id), joinedAt).state;
  apply(alice, {
    action: 'mira.room.accept',
    revision: 1,
    capabilities: ['chat'],
    noticeVersion: version,
    audienceAdultConfirmed: true,
  });
  const staged = apply(bob, {
    action: 'mira.room.choice',
    choice: 'on',
    version,
    acceptanceRevision: 1,
  }) as { pendingId?: string };
  apply(bob, { action: 'mira.room.confirm', pendingId: staged.pendingId });
  room = {
    ...room,
    liveActivities: {
      ...EMPTY_ACTIVITIES,
      assessment: {
        status: 'closed',
        released: false,
        items: [{ id: q1, prompt: 'Explain why', kind: 'long' }],
        responses: [
          {
            participantId: bob,
            itemId: q1,
            answer: 'Something only Bob wrote',
            revision: 0,
            // Submitted under Bob's current on, as the room binds it.
            mira: {
              accountId: bob,
              revision: room.miraRoom?.choices[bob]?.revision ?? -1,
            },
          },
        ],
      },
    },
  };
});

describe('analyzeMeetAssessment', () => {
  it('returns the report when every author stays on, and starts the cooldown', async () => {
    const result = await analyzeMeetAssessment(access, { locale: 'en' });
    expect(result).toMatchObject({ kind: 'ready' });
    expect(actions()).toEqual([
      'activities.assessment.analysis',
      'activities.assessment.analysis.prepare',
      'activities.assessment.analysis.dispatch',
      'activities.assessment.analysis.check',
      'activities.assessment.analysis.release',
      'activities.assessment.analysis.finish',
      'activities.assessment.analysis.confirm',
    ]);
    expect(room.assessmentAnalysis?.finishedAt).toBeDefined();
    if (result.kind !== 'ready') throw new Error('Expected a report');
    expect(result.analysis).toMatchObject({ answered: '<5', withheld: 'none' });
    expect(room.assessmentAnalysisRelease?.report).toEqual(result.analysis);
  });

  it('returns the kept report again, unbilled, while too few accounts changed', async () => {
    const first = await analyzeMeetAssessment(access, { locale: 'en' });
    const generated = f.generate.mock.calls.length;
    const again = await analyzeMeetAssessment(access, { locale: 'en' });
    expect(again).toEqual(first);
    expect(f.generate.mock.calls.length).toBe(generated);
    expect(actions().slice(-1)).toEqual(['activities.assessment.analysis']);
  });

  it('never sends the answers once an author opts out before dispatch', async () => {
    f.generate.mockImplementation(async (actor, input) => {
      optOut();
      return generate(actor, input);
    });
    await expect(
      analyzeMeetAssessment(access, { locale: 'en' })
    ).rejects.toMatchObject({
      status: 409,
      code: 'MIRA_ROOM_CONSENT_REQUIRED',
    });
    expect(actions()).not.toContain('activities.assessment.analysis.release');
    expect(actions().at(-1)).toBe('activities.assessment.analysis.finish');
  });

  it('discards the response when an author opts out during the lease', async () => {
    duringProvider = optOut;
    await expect(
      analyzeMeetAssessment(access, { locale: 'en' })
    ).rejects.toMatchObject({
      status: 409,
      code: 'MIRA_ROOM_CONSENT_REQUIRED',
    });
    // The opt-out waited for the lease, then took effect at its release.
    expect(room.miraRoom?.choices[bob]?.choice).toBe('off');
    expect(actions().at(-1)).toBe('activities.assessment.analysis.finish');
  });

  it('withholds the report when consent changes after generation', async () => {
    f.checkConsent.mockImplementation(async () => {
      if (f.generate.mock.calls.length) optOut();
    });
    await expect(
      analyzeMeetAssessment(access, { locale: 'en' })
    ).rejects.toMatchObject({
      status: 409,
      code: 'MIRA_ROOM_CONSENT_REQUIRED',
    });
    expect(actions()).toEqual([
      'activities.assessment.analysis',
      'activities.assessment.analysis.prepare',
      'activities.assessment.analysis.dispatch',
      'activities.assessment.analysis.check',
      'activities.assessment.analysis.release',
      'activities.assessment.analysis.finish',
    ]);
    expect(room.assessmentAnalysisRelease).toBeUndefined();
  });

  it.each([
    ['withdrawal', 409, 'MIRA_ROOM_CONSENT_REQUIRED'],
    ['room end', 503, 'ASSESSMENT_ANALYSIS_UNAVAILABLE'],
  ])(
    'withholds an accepted report when %s lands during settlement',
    async (change, status, code) => {
      f.generate.mockImplementation(async (actor, input) => {
        const result = await generate(actor, input);
        expect(room.assessmentAnalysisRelease?.report).toBeDefined();
        if (change === 'withdrawal') optOut();
        else room = endMeetRoom(room, new Date().toISOString());
        return result;
      });
      await expect(
        analyzeMeetAssessment(access, { locale: 'en' })
      ).rejects.toMatchObject({ status, code });
      expect(actions().slice(-2)).toEqual([
        'activities.assessment.analysis.finish',
        'activities.assessment.analysis.confirm',
      ]);
      expect(room.assessmentAnalysisRelease?.report).toBeUndefined();
    }
  );

  it('finishes the run when generation fails', async () => {
    f.generate.mockRejectedValue(new Error('provider down'));
    await expect(
      analyzeMeetAssessment(access, { locale: 'en' })
    ).rejects.toThrow('provider down');
    expect(actions()).toEqual([
      'activities.assessment.analysis',
      'activities.assessment.analysis.prepare',
      'activities.assessment.analysis.finish',
    ]);
    expect(room.assessmentAnalysis?.finishedAt).toBeDefined();
  });

  it('reserves and bills nothing when nobody answered', async () => {
    room = {
      ...room,
      liveActivities: {
        ...room.liveActivities!,
        assessment: { ...room.liveActivities!.assessment, responses: [] },
      },
    };
    await expect(
      analyzeMeetAssessment(access, { locale: 'en' })
    ).resolves.toEqual({ kind: 'empty' });
    expect(f.generate).not.toHaveBeenCalled();
    expect(room.assessmentAnalysis).toBeUndefined();
  });

  it('re-reads contributing choices before preparing the prompt', async () => {
    f.call.mockImplementation(async (_access, command) => {
      const response = apply(alice, command);
      if (command.action === 'activities.assessment.analysis') optOut();
      return response;
    });
    await expect(
      analyzeMeetAssessment(access, { locale: 'en' })
    ).resolves.toEqual({ kind: 'empty' });
    expect(f.generate).not.toHaveBeenCalled();
    expect(actions()).toEqual([
      'activities.assessment.analysis',
      'activities.assessment.analysis.prepare',
      'activities.assessment.analysis.finish',
    ]);
  });

  it('clears the cached report immediately on a contributor withdrawal', async () => {
    await analyzeMeetAssessment(access, { locale: 'en' });
    optOut();
    expect(room.assessmentAnalysisRelease?.report).toBeUndefined();
    await expect(
      analyzeMeetAssessment(access, { locale: 'en' })
    ).resolves.toEqual({ kind: 'empty' });
    expect(f.generate).toHaveBeenCalledTimes(1);
  });

  it('rejects invalid provider output before submitting a report to finish', async () => {
    f.generate.mockImplementation((actor, input) =>
      generate(actor, input, '{}')
    );
    await expect(
      analyzeMeetAssessment(access, { locale: 'en' })
    ).rejects.toMatchObject({ code: 'ASSESSMENT_ANALYSIS_UNAVAILABLE' });
    expect(f.call.mock.calls.at(-1)?.[1]).toMatchObject({
      action: 'activities.assessment.analysis.finish',
    });
    expect(f.call.mock.calls.at(-1)?.[1]).not.toHaveProperty('report');
    expect(room.assessmentAnalysisRelease).toBeUndefined();
  });

  describe('refresh after answers change', () => {
    beforeEach(openAssessment);

    it('analyzes again after a learner edits an answer', async () => {
      await analyzeMeetAssessment(access, { locale: 'en' });
      await expect(
        analyzeMeetAssessment(access, { locale: 'en' })
      ).resolves.toMatchObject({ kind: 'ready' });
      expect(f.generate).toHaveBeenCalledTimes(1);
      submit(bob, 'Bob changed his mind');
      expect(room.assessmentAnalysisRelease?.report).toBeUndefined();
      afterCooldown();
      await expect(
        analyzeMeetAssessment(access, { locale: 'en' })
      ).resolves.toMatchObject({ kind: 'ready' });
      expect(f.generate).toHaveBeenCalledTimes(2);
      expect(prompts().at(-1)).toContain('Bob changed his mind');
      expect(room.assessmentAnalysisRelease?.report).toBeDefined();
    });

    it('refuses as a consent change only when a contributor turned Mira off', async () => {
      joinWithMiraOn(carol);
      submit(carol, 'Carol answered');
      await analyzeMeetAssessment(access, { locale: 'en' });
      optOut();
      afterCooldown();
      await expect(
        analyzeMeetAssessment(access, { locale: 'en' })
      ).rejects.toMatchObject({
        status: 409,
        code: 'MIRA_ROOM_CONSENT_REQUIRED',
      });
      expect(f.generate).toHaveBeenCalledTimes(1);
    });

    it('asks for more answers when an edit and too few new learners change the read', async () => {
      await analyzeMeetAssessment(access, { locale: 'en' });
      joinWithMiraOn(carol);
      submit(carol, 'Carol answered');
      submit(bob, 'Bob changed his mind');
      afterCooldown();
      await expect(
        analyzeMeetAssessment(access, { locale: 'en' })
      ).rejects.toMatchObject({
        status: 409,
        code: 'ASSESSMENT_ANALYSIS_NEEDS_MORE_ANSWERS',
      });
      expect(f.generate).toHaveBeenCalledTimes(1);
    });

    it('reports answers that change during the run as stale, not as consent', async () => {
      duringProvider = () => submit(bob, 'Bob changed his mind');
      await expect(
        analyzeMeetAssessment(access, { locale: 'en' })
      ).rejects.toMatchObject({
        status: 409,
        code: 'ASSESSMENT_ANALYSIS_STALE',
      });
      expect(room.miraRoom?.choices[bob]?.choice).toBe('on');
      expect(room.assessmentAnalysisRelease).toBeUndefined();
      expect(actions().at(-1)).toBe('activities.assessment.analysis.finish');
    });

    it('still refuses as consent when an author opts out and edits during the run', async () => {
      duringProvider = () => {
        submit(bob, 'Bob changed his mind');
        optOut();
      };
      await expect(
        analyzeMeetAssessment(access, { locale: 'en' })
      ).rejects.toMatchObject({
        status: 409,
        code: 'MIRA_ROOM_CONSENT_REQUIRED',
      });
      expect(room.assessmentAnalysisRelease).toBeUndefined();
    });
  });

  it('reports a kept report it cannot read as unavailable, not as consent', async () => {
    await analyzeMeetAssessment(access, { locale: 'en' });
    room = {
      ...room,
      assessmentAnalysisRelease: {
        ...room.assessmentAnalysisRelease!,
        report: { unreadable: true },
      },
    };
    await expect(
      analyzeMeetAssessment(access, { locale: 'en' })
    ).rejects.toMatchObject({
      status: 503,
      code: 'ASSESSMENT_ANALYSIS_UNAVAILABLE',
    });
  });
});
