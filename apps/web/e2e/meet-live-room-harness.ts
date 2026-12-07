import type { Browser, Page, Route } from '@playwright/test';
import {
  assessmentAnalysisOutputSchema,
  settleAssessmentAnalysis,
} from '../../../packages/meet-core/src/features/call/server/live-activities/mira-assessment-analysis-schema';
import type {
  AssessmentAnalysisInput,
  AssessmentAnalysisPreparation,
  AssessmentAnalysisReply,
} from '../../../packages/realtime/src/meet/live-activities-analysis';
import { applyLiveActivities } from '../../../packages/realtime/src/meet/live-activities';
import type { MeetRealtimeClientMessage } from '../../../packages/realtime/src/meet/messages';
import { createMeetPresence } from '../../../packages/realtime/src/meet/room';
import { MIRA_ROOM_NOTICE_VERSION } from '../../../packages/realtime/src/meet/room-mira-acceptance';
import {
  host,
  player,
  room,
  uuid,
} from '../../../packages/realtime/src/meet/room-quiz-arena.fixtures';
import {
  type RoomServiceState,
  roomService,
} from '../../../packages/realtime/src/meet/room-service';

/**
 * One shared Meet room for several browser contexts. Each context is one
 * person; their `/api/meet-call/<id>/quiz-arena|polls` requests run through
 * the real room-service reducer, and the room's pushes are delivered to the
 * other pages through the real room message handler. Live-activity socket
 * frames run through the real live-activities reducer and fan out the way the
 * room sends them. Assessment analysis runs the real room read and settlement
 * with the model's reply mocked. Only the network and socket hops are local,
 * with a fixed delay standing in for each.
 */
export type Person = { page: Page; n: number; reachable: boolean };

type Token = ReturnType<typeof player> | typeof host;
type Message = { type: string };

export const MEETING_ID = uuid(9999);

const tokenOf = (n: number): Token => (n === 0 ? host : player(n));

/** A model reply shaped like Mira's, built from what the room let it read. */
function mockedModelReply(
  input: Extract<AssessmentAnalysisInput, { empty: false }>
) {
  return {
    summary: `Mocked reading of ${input.items.length} questions.`,
    items: input.items.map((item, index) => ({
      id: item.id,
      difficulty: 'medium',
      note: `Mocked note ${index + 1}`,
      misconceptions: item.answers?.length
        ? [`Mocked misconception from ${item.answers.length} written answers`]
        : [],
    })),
    misconceptions: ['Mocked shared misconception'],
    followUps: ['Mocked follow-up'],
  };
}

export function createLiveRoom(
  participants: number,
  {
    latencyMs = 250,
    pushMs = 60,
    hostPresent = false,
    parley = false,
    scenarioCard = null as Record<string, unknown> | null,
  } = {}
) {
  let state: RoomServiceState = room(participants);
  if (hostPresent)
    state.presence[host.userId] = createMeetPresence(
      host,
      '2026-11-18T00:00:00Z'
    );
  const people: Person[] = [];
  const posts: Array<{ n: number; action: string }> = [];
  /** Every live-activity frame sent or delivered, as it crossed the socket. */
  const wire: string[] = [];
  /** What the mocked model was given, one entry per billed analysis. */
  const modelInputs: AssessmentAnalysisInput[] = [];
  const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

  const deliver = (person: Person, message: unknown) => {
    wire.push(JSON.stringify(message));
    if (!person.reachable) return;
    void wait(pushMs)
      .then(() =>
        person.page.evaluate(
          (m) =>
            (
              window as unknown as { __activityMessage?: (m: unknown) => void }
            ).__activityMessage?.(m),
          message
        )
      )
      .catch(() => undefined);
  };

  const activity = (n: number, message: MeetRealtimeClientMessage) => {
    const token = tokenOf(n);
    wire.push(JSON.stringify(message));
    const result = applyLiveActivities(
      state,
      { message, token, now: new Date().toISOString() } as never,
      { assessment: true, parley }
    );
    if (!result) return null;
    state = result.state;
    const self = people.filter((person) => person.n === n);
    for (const frame of result.reply ?? [])
      for (const person of self) deliver(person, frame);
    for (const frame of result.broadcast ?? [])
      for (const person of people) deliver(person, frame);
    for (const frame of result.toManagers ?? [])
      for (const person of people.filter(({ n }) => n === 0))
        deliver(person, frame);
    for (const { userId, message: frame } of result.direct ?? [])
      for (const person of people.filter(
        (person) => tokenOf(person.n).userId === userId
      ))
        deliver(person, frame);
    return result;
  };

  const analysis = (token: Token) => {
    const read = command(token, { action: 'activities.assessment.analysis' });
    if (read.status) return read;
    const reply = read.body as AssessmentAnalysisReply;
    if ('cached' in reply)
      return { ...read, body: { kind: 'ready', analysis: reply.report } };
    if ('empty' in reply) return { ...read, body: { kind: 'empty' } };
    // The Worker reads current choices during preparation, checks one
    // transport lease, and finishes the current attempt before returning.
    const { requestId } = reply;
    const leaseId = crypto.randomUUID();
    const fence = (kind: string, extra = {}) =>
      command(token, {
        action: `activities.assessment.analysis.${kind}`,
        requestId,
        ...extra,
      });
    const prepared = fence('prepare');
    if (prepared.status) {
      fence('finish');
      return prepared;
    }
    const input = prepared.body as AssessmentAnalysisPreparation;
    if ('cached' in input) {
      fence('finish');
      return { ...prepared, body: { kind: 'ready', analysis: input.report } };
    }
    if (input.empty) {
      fence('finish');
      return { ...prepared, body: { kind: 'empty' } };
    }
    const admitted = fence('dispatch', { leaseId });
    if (admitted.status) {
      fence('finish');
      return admitted;
    }
    const refused = (result: object) => ({
      ...result,
      status: 409,
      body: { code: 'MIRA_ROOM_CONSENT_REQUIRED' },
    });
    const checked = fence('check', { leaseId });
    if ((checked.body as { current?: boolean }).current !== true) {
      fence('release', { leaseId });
      return refused(fence('finish'));
    }
    modelInputs.push(input);
    const released = fence('release', { leaseId });
    const analysis = settleAssessmentAnalysis(
      input,
      assessmentAnalysisOutputSchema.parse(mockedModelReply(input))
    );
    const finished = fence('finish', { report: analysis });
    if (
      (released.body as { current?: boolean }).current !== true ||
      (finished.body as { current?: boolean }).current !== true
    )
      return refused(finished);
    const confirmed = fence('confirm');
    if ((confirmed.body as { current?: boolean }).current !== true)
      return refused(confirmed);
    return { ...read, body: { kind: 'ready', analysis } };
  };

  const push = (message: Message) => {
    for (const person of people) {
      if (!person.reachable) continue;
      void wait(pushMs)
        .then(() =>
          person.page.evaluate(
            (m) =>
              (
                window as unknown as { __roomMessage?: (m: unknown) => void }
              ).__roomMessage?.(m),
            message
          )
        )
        .catch(() => undefined);
    }
  };

  const command = (token: Token, body: Record<string, unknown>) => {
    const result = roomService(state, token, body);
    if (!result.status || result.status < 400) state = result.state;
    for (const message of (result.messages ?? []) as Message[]) push(message);
    return result;
  };

  const arenaCommand = (body: Record<string, unknown>) => {
    const stamped =
      body.action === 'setup'
        ? {
            ...body,
            board: { ...(body.board as object), source: 'manual' },
          }
        : body.action === 'pickTile'
          ? { ...body, source: 'host' }
          : body;
    return { ...stamped, action: `arena.${String(body.action)}` };
  };

  async function serve(route: Route, n: number) {
    const token = tokenOf(n);
    const request = route.request();
    const url = new URL(request.url());
    // The locked scenario card: hosts read it; everyone else is refused.
    if (url.pathname.endsWith('/scenario')) {
      await wait(latencyMs);
      const allowed = n === 0 && scenarioCard !== null;
      await route.fulfill({
        status: allowed ? 200 : 403,
        contentType: 'application/json',
        body: JSON.stringify(allowed ? scenarioCard : {}),
      });
      return;
    }
    const tool = url.pathname.endsWith('/polls')
      ? 'polls'
      : url.pathname.endsWith('/mira-analysis')
        ? 'analysis'
        : 'quiz-arena';
    if (request.method() !== 'GET') {
      const body = request.postDataJSON() as Record<string, unknown>;
      posts.push({ n, action: String(body.action) });
    }
    await wait(latencyMs);
    let result: ReturnType<typeof roomService>;
    if (tool === 'analysis') {
      result = analysis(token);
    } else if (request.method() === 'GET') {
      const since = url.searchParams.get('sinceSeq');
      result =
        tool === 'polls'
          ? command(token, { action: 'poll.list' })
          : command(token, {
              action: 'arena.state',
              ...(since ? { sinceSeq: Number(since) } : {}),
            });
    } else {
      const body = request.postDataJSON() as Record<string, unknown>;
      result = command(
        token,
        tool === 'polls'
          ? { ...body, action: `poll.${String(body.action)}` }
          : arenaCommand(body)
      );
    }
    await route.fulfill({
      status: result.status ?? 200,
      contentType: 'application/json',
      body: JSON.stringify(result.body ?? {}),
    });
  }

  return {
    people,
    posts,
    wire,
    modelInputs,
    /** Sends one live-activity command as person `n`, as their socket would. */
    activityCommand(n: number, command: Record<string, unknown>) {
      const assessment = state.liveActivities?.assessment;
      const result = activity(n, {
        type: 'activity.command',
        command: {
          attemptId: assessment?.attempt ?? null,
          from: assessment?.status ?? 'draft',
          ...command,
        },
      } as MeetRealtimeClientMessage);
      const refused = result?.reply?.find((frame) => frame.type === 'error');
      if (refused) throw new Error(JSON.stringify(refused));
    },
    /** Room Mira accepted, with these people's current choice on. */
    miraOn: (ns: readonly number[]) => {
      state = {
        ...state,
        miraRoom: {
          acceptance: { noticeVersion: MIRA_ROOM_NOTICE_VERSION, revision: 1 },
          choices: Object.fromEntries(
            ns.map((n) => [
              tokenOf(n).accountId,
              {
                choice: 'on',
                version: MIRA_ROOM_NOTICE_VERSION,
                acceptanceRevision: 1,
                meetingId: MEETING_ID,
                accountId: tokenOf(n).accountId,
                recordedAt: 1,
                revision: 1,
              },
            ])
          ),
        },
      } as RoomServiceState;
    },
    /** Runs a room command as the host before or between page actions. */
    seed: (body: Record<string, unknown>) => {
      const result = command(host, body);
      if (result.status) throw new Error(JSON.stringify(result.body));
      return result.body as Record<string, unknown>;
    },
    async join(
      browser: Browser,
      n: number,
      {
        tool = 'quiz-arena',
        theme = 'light',
        width = 1440,
        height = 900,
        pane = 'side',
        scenario = '',
        publicSettings = false,
      } = {}
    ) {
      const context = await browser.newContext({
        viewport: { width, height },
      });
      await context.route('**/api/meet-call/**', (route) => serve(route, n));
      await context.exposeBinding('__activitySend', (_source, message) =>
        activity(n, message as MeetRealtimeClientMessage)
      );
      const page = await context.newPage();
      const person = { page, n, reachable: true };
      people.push(person);
      await page.goto(
        `/?scene=live-room&tool=${tool}&as=${n}&theme=${theme}&ui=sorbet&pane=${pane}${scenario ? `&scenario=${scenario}` : ''}${publicSettings ? '&public=1' : ''}`
      );
      return person;
    },
    /**
     * A socket reconnect, answered as the room's admission reply is: the
     * ready frame, then the board announcement while a board exists.
     */
    reconnect: (person: Person) =>
      person.page.evaluate(
        ({ roomId, active }) => {
          const send = (
            window as unknown as { __roomMessage?: (m: unknown) => void }
          ).__roomMessage;
          send?.({ type: 'ready', admission: 'admitted', roomId });
          if (active !== null) send?.({ type: 'quizArena.changed', active });
        },
        {
          roomId: MEETING_ID,
          active: state.quizArena ? state.quizArena.phase !== 'ended' : null,
        }
      ),
    get state() {
      return state;
    },
  };
}

/** A 5 × 5 board with 100–500 point tiers, single-choice questions. */
export function arenaBoard() {
  const categories = ['Algebra', 'Biology', 'History', 'Physics', 'Language'];
  return {
    title: 'Friday review',
    categories,
    tierPoints: [100, 200, 300, 400, 500],
    tiles: categories.flatMap((category, categoryIndex) =>
      [0, 1, 2, 3, 4].map((tierIndex) => ({
        categoryIndex,
        tierIndex,
        question: {
          type: 'single_choice',
          question: `${category} question ${tierIndex + 1}: which option is right?`,
          options: ['Option A', 'Option B', 'Option C', 'Option D'],
          correctIndex: 1,
          explanation: 'Option B is the reference answer.',
        },
      }))
    ),
  };
}
