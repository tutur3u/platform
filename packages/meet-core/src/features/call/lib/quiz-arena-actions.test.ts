import {
  MutationObserver,
  QueryClient,
  QueryObserver,
} from '@tanstack/react-query';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  arena,
  host,
  ok,
  player,
  setup,
  view,
} from '../../../../../realtime/src/meet/room-quiz-arena.fixtures';
import type { QuizArenaActionResult } from '../server/quiz-arena';
import { participantArenaView } from './participant-views';
import { type QuizArenaClientView, quizArenaKey } from './quiz-arena-client';
import { pendingArenaView } from './quiz-arena-optimistic';
import {
  type AcceptedArenaAction,
  drawnArenaActions,
  quizArenaMutationOptions,
} from './use-quiz-arena-actions';

const allAnswer = { answerMode: 'all_answer', playMode: 'individual' } as const;
const key = quizArenaKey('meeting', 'host');

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}

const activeIds = (value: QuizArenaClientView | undefined) =>
  value?.kind === 'full'
    ? value.tiles
        .filter(({ status }) => status === 'active')
        .map(({ id }) => id)
    : [];

let client: QueryClient;
afterEach(() => client?.clear());

function start(reply: Promise<QuizArenaActionResult>) {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const state = setup(allAnswer);
  const confirmed = view(state, 0, true);
  client.setQueryData(key, confirmed);
  let accepted: AcceptedArenaAction | undefined;
  const observer = new MutationObserver(
    client,
    quizArenaMutationOptions(
      client,
      'meeting',
      'host',
      {
        onAccepted: (next) => {
          accepted = next;
        },
      },
      () => reply
    )
  );
  const acting = () => {
    const cached = client.getQueryData<QuizArenaClientView>(key);
    return pendingArenaView(
      cached,
      drawnArenaActions(observer.getCurrentResult(), accepted, cached)
    );
  };
  return { state, confirmed, observer, acting };
}

describe('Quiz Arena actions against a real query cache', () => {
  it('draws a held pick only on the acting view, never in the cache or the preview', async () => {
    const reply = deferred<QuizArenaActionResult>();
    const { state, confirmed, observer, acting } = start(reply.promise);
    const [mine] = arena(state).tiles;
    const run = observer
      .mutate({ action: 'pickTile', tileId: mine!.id })
      .catch(() => undefined);
    await vi.waitFor(() =>
      expect(observer.getCurrentResult().isPending).toBe(true)
    );

    const stored = client.getQueryData<QuizArenaClientView>(key);
    expect(stored).toBe(confirmed);
    expect(activeIds(acting())).toEqual([mine!.id]);
    if (stored?.kind !== 'full') throw new Error('expected a full view');
    expect(activeIds(participantArenaView(stored))).toEqual([]);

    reply.reject(
      Object.assign(new Error('Tile is not available'), { status: 409 })
    );
    await run;
    expect(activeIds(acting())).toEqual([]);
  });

  it("keeps another manager's pick when this host's pick is refused", async () => {
    const reply = deferred<QuizArenaActionResult>();
    const { state, observer, acting } = start(reply.promise);
    const [mine, theirs] = arena(state).tiles;
    const run = observer
      .mutate({ action: 'pickTile', tileId: mine!.id })
      .catch(() => undefined);
    await vi.waitFor(() =>
      expect(observer.getCurrentResult().isPending).toBe(true)
    );

    // The room confirms another manager's pick while this one is held.
    const room = ok(state, host, {
      action: 'arena.pickTile',
      tileId: theirs!.id,
      source: 'host',
    });
    client.setQueryData(key, view(room, 0, true));
    expect(activeIds(acting())).toEqual([theirs!.id]);

    reply.reject(
      Object.assign(new Error('Tile is not available'), { status: 409 })
    );
    await run;
    expect(activeIds(client.getQueryData(key))).toEqual([theirs!.id]);
    expect(activeIds(acting())).toEqual([theirs!.id]);
  });

  it('keeps drawing a confirmed pick until the room view is read back', async () => {
    const reply = deferred<QuizArenaActionResult>();
    const { state, observer, acting } = start(reply.promise);
    const [mine] = arena(state).tiles;
    const read = deferred<QuizArenaClientView>();
    const unsubscribe = new QueryObserver(client, {
      queryKey: key,
      queryFn: () => read.promise,
      staleTime: Number.POSITIVE_INFINITY,
    }).subscribe(() => undefined);

    const picked = ok(state, host, {
      action: 'arena.pickTile',
      tileId: mine!.id,
      source: 'host',
    });
    const run = observer.mutate({ action: 'pickTile', tileId: mine!.id });
    reply.resolve({ ok: true, seq: arena(picked).seq });
    await vi.waitFor(() =>
      expect(client.getQueryState(key)?.fetchStatus).toBe('fetching')
    );
    // The room said yes, but its view has not arrived: the pick stays drawn.
    expect(observer.getCurrentResult().isPending).toBe(true);
    expect(activeIds(acting())).toEqual([mine!.id]);

    read.resolve(view(picked, 0, true));
    await run;
    expect(observer.getCurrentResult().isPending).toBe(false);
    expect(activeIds(client.getQueryData(key))).toEqual([mine!.id]);
    expect(activeIds(acting())).toEqual([mine!.id]);
    unsubscribe();
  });

  it('keeps an accepted pick drawn when the read back fails, until a read reaches it', async () => {
    const reply = deferred<QuizArenaActionResult>();
    const { state, observer, acting } = start(reply.promise);
    const [mine] = arena(state).tiles;
    const picked = ok(state, host, {
      action: 'arena.pickTile',
      tileId: mine!.id,
      source: 'host',
    });
    let reads = 0;
    const unsubscribe = new QueryObserver(client, {
      queryKey: key,
      queryFn: async () => {
        reads += 1;
        if (reads === 1) throw new Error('read failed');
        return view(picked, 0, true);
      },
      staleTime: Number.POSITIVE_INFINITY,
    }).subscribe(() => undefined);

    const run = observer.mutate({ action: 'pickTile', tileId: mine!.id });
    reply.resolve({ ok: true, seq: arena(picked).seq });
    await run;
    expect(reads).toBe(1);
    expect(observer.getCurrentResult().isPending).toBe(false);
    // The cache is still behind the room, so the accepted pick stays drawn.
    expect(activeIds(client.getQueryData(key))).toEqual([]);
    expect(activeIds(acting())).toEqual([mine!.id]);

    await client.refetchQueries({ queryKey: key });
    expect(activeIds(client.getQueryData(key))).toEqual([mine!.id]);
    expect(activeIds(acting())).toEqual([mine!.id]);
    unsubscribe();
  });

  it('keeps an accepted answer when a later change is refused and no read gets through', async () => {
    client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const playerKey = quizArenaKey('meeting', 'player');
    const state = setup(allAnswer);
    const [tile] = arena(state).tiles;
    const picked = ok(state, host, {
      action: 'arena.pickTile',
      tileId: tile!.id,
      source: 'host',
    });
    const [first, second] = tile!.question.options!;
    const answered = ok(picked, player(1), {
      action: 'arena.answer',
      tileId: tile!.id,
      answer: { optionId: first!.id },
    });
    client.setQueryData(playerKey, view(picked, 1));
    const unsubscribe = new QueryObserver(client, {
      queryKey: playerKey,
      queryFn: async (): Promise<QuizArenaClientView> => {
        throw new Error('read failed');
      },
      staleTime: Number.POSITIVE_INFINITY,
    }).subscribe(() => undefined);
    let sent = 0;
    let accepted: AcceptedArenaAction | undefined;
    const observer = new MutationObserver(
      client,
      quizArenaMutationOptions(
        client,
        'meeting',
        'player',
        {
          onAccepted: (next) => {
            accepted = next;
          },
        },
        async () => {
          sent += 1;
          if (sent === 1) return { ok: true, seq: arena(answered).seq };
          throw Object.assign(new Error('Time is up'), { status: 409 });
        }
      )
    );
    const myAnswer = () => {
      const cached = client.getQueryData<QuizArenaClientView>(playerKey);
      const shown = pendingArenaView(
        cached,
        drawnArenaActions(observer.getCurrentResult(), accepted, cached)
      );
      return shown?.kind === 'full'
        ? shown.tiles.find(({ id }) => id === tile!.id)?.myAnswer
        : undefined;
    };

    await observer.mutate({
      action: 'answer',
      tileId: tile!.id,
      answer: { optionId: first!.id },
    });
    expect(myAnswer()).toEqual({ optionId: first!.id });

    await observer
      .mutate({
        action: 'answer',
        tileId: tile!.id,
        answer: { optionId: second!.id },
      })
      .catch(() => undefined);
    // The room still holds the first answer, so the screen does too.
    expect(observer.getCurrentResult().isError).toBe(true);
    expect(myAnswer()).toEqual({ optionId: first!.id });
    unsubscribe();
  });

  it('opens a drawn pick on the room clock, not the device clock', () => {
    const state = setup(allAnswer);
    const [tile] = arena(state).tiles;
    const confirmed = view(state, 0, true);
    const submittedAt = Date.UTC(2026, 11, 3, 2, 0, 0);
    const drawn = [
      { action: { action: 'pickTile', tileId: tile!.id }, submittedAt },
    ] as const;
    for (const skew of [-45_000, 0, 45_000]) {
      const shown = pendingArenaView(confirmed, drawn, skew);
      const open =
        shown?.kind === 'full'
          ? shown.tiles.find(({ id }) => id === tile!.id)
          : undefined;
      expect(open?.status).toBe('active');
      expect(open?.openedAt).toBe(submittedAt + skew);
    }
  });
});
