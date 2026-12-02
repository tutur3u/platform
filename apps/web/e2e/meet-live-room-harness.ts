import type { Browser, Page, Route } from '@playwright/test';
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
 * other pages through the real room message handler. Only the network and
 * socket hops are local, with a fixed delay standing in for each.
 */
export type Person = { page: Page; n: number; reachable: boolean };

type Token = ReturnType<typeof player> | typeof host;
type Message = { type: string };

export const MEETING_ID = uuid(9999);

export function createLiveRoom(
  participants: number,
  { latencyMs = 250, pushMs = 60 } = {}
) {
  let state: RoomServiceState = room(participants);
  const people: Person[] = [];
  const posts: Array<{ n: number; action: string }> = [];
  const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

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
    const token: Token = n === 0 ? host : player(n);
    const request = route.request();
    const url = new URL(request.url());
    const tool = url.pathname.endsWith('/polls') ? 'polls' : 'quiz-arena';
    if (request.method() !== 'GET') {
      const body = request.postDataJSON() as Record<string, unknown>;
      posts.push({ n, action: String(body.action) });
    }
    await wait(latencyMs);
    let result: ReturnType<typeof roomService>;
    if (request.method() === 'GET') {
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
    /** Runs a room command as the host before or between page actions. */
    seed: (body: Record<string, unknown>) => {
      const result = command(host, body);
      if (result.status) throw new Error(JSON.stringify(result.body));
      return result.body as Record<string, unknown>;
    },
    async join(
      browser: Browser,
      n: number,
      { tool = 'quiz-arena', theme = 'light', width = 1440, height = 900 } = {}
    ) {
      const context = await browser.newContext({
        viewport: { width, height },
      });
      await context.route('**/api/meet-call/**', (route) => serve(route, n));
      const page = await context.newPage();
      const person = { page, n, reachable: true };
      people.push(person);
      await page.goto(
        `/?scene=live-room&tool=${tool}&as=${n}&theme=${theme}&ui=sorbet`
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
