import { describe, expect, it } from 'vitest';
import {
  arena,
  host,
  ok,
  player,
  run,
  setup,
  uuid,
  view,
} from '../../../../../realtime/src/meet/room-quiz-arena.fixtures';
import {
  arenaAnswerStatus,
  ARENA_REFUSAL_KEYS,
  arenaRefusalKey,
  canAnswerArena,
  canBuzzArena,
  expireArenaStatus,
} from './quiz-arena-answer-status';
import {
  QUIZ_ARENA_REFUSAL,
  QUIZ_ARENA_REFUSAL_CODES,
} from '../../../../../realtime/src/meet/room-quiz-arena-refusals';
import { optimisticArenaView } from './quiz-arena-optimistic';

const allAnswer = { answerMode: 'all_answer', playMode: 'individual' } as const;
const buzzIn = { answerMode: 'buzz_in', playMode: 'individual' } as const;
const firstTile = (state: ReturnType<typeof setup>) => arena(state).tiles[0]!;

describe('optimisticArenaView', () => {
  it('opens an available tile for the host at once and keeps seq', () => {
    const state = setup(allAnswer);
    const before = view(state, 0, true);
    const tileId = firstTile(state).id;
    const next = optimisticArenaView(
      before,
      { action: 'pickTile', tileId },
      1234
    );
    expect(next?.kind).toBe('full');
    if (next?.kind !== 'full') return;
    expect(next.seq).toBe(before.seq);
    expect(next.meta).toMatchObject({
      phase: 'question',
      activeTileId: tileId,
    });
    expect(next.tiles.find(({ id }) => id === tileId)).toMatchObject({
      status: 'active',
      openedAt: 1234,
    });
    // The room's own read lands on the same tile.
    const confirmed = view(
      ok(state, host, { action: 'arena.pickTile', tileId, source: 'host' }),
      0,
      true
    );
    expect(confirmed.meta.activeTileId).toBe(next.meta.activeTileId);
  });

  it('draws nothing the room would refuse', () => {
    const state = setup(allAnswer);
    const tileId = firstTile(state).id;
    expect(
      optimisticArenaView(view(state, 1), { action: 'pickTile', tileId }, 1)
    ).toBeUndefined();
    const picked = ok(state, host, {
      action: 'arena.pickTile',
      tileId,
      source: 'host',
    });
    expect(
      optimisticArenaView(
        view(picked, 0, true),
        { action: 'pickTile', tileId },
        1
      )
    ).toBeUndefined();
  });

  it('marks a player answer as theirs before the room confirms it', () => {
    const state = setup(allAnswer);
    const tile = firstTile(state);
    const picked = ok(state, host, {
      action: 'arena.pickTile',
      tileId: tile.id,
      source: 'host',
    });
    const optionId = tile.question.options![1]!.id;
    const next = optimisticArenaView(
      view(picked, 1),
      { action: 'answer', tileId: tile.id, answer: { optionId } },
      1
    );
    if (next?.kind !== 'full') throw new Error('expected a full view');
    const mine = next.tiles.find(({ id }) => id === tile.id)!;
    expect(mine.myAnswer).toEqual({ optionId });
    expect(mine.answerCount).toBe(1);
  });
});

describe('arenaAnswerStatus', () => {
  it('names what a player waits for on the board and while answering', () => {
    const state = setup(allAnswer);
    const tile = firstTile(state);
    const board = view(state, 1);
    expect(arenaAnswerStatus(board, undefined, uuid(1), false)).toEqual({
      kind: 'waiting_host',
    });
    const picked = ok(state, host, {
      action: 'arena.pickTile',
      tileId: tile.id,
      source: 'host',
    });
    const open = view(picked, 1);
    const live = open.tiles.find(({ id }) => id === tile.id);
    expect(arenaAnswerStatus(open, live, uuid(1), false)).toEqual({
      kind: 'answer_now',
      team: false,
    });
    const answered = view(
      ok(picked, player(1), {
        action: 'arena.answer',
        tileId: tile.id,
        answer: { optionId: tile.question.options![0]!.id },
      }),
      1
    );
    const mine = answered.tiles.find(({ id }) => id === tile.id);
    expect(arenaAnswerStatus(answered, mine, uuid(1), false)?.kind).toBe(
      'answered'
    );
    expect(arenaAnswerStatus(answered, mine, uuid(1), true)?.kind).toBe(
      'locked'
    );
    expect(
      arenaAnswerStatus(view(picked, 0, true), live, uuid(0), false)
    ).toBeNull();
  });

  it('tells a buzz-in player to buzz first, then their place in line', () => {
    const state = setup(buzzIn);
    const tileId = firstTile(state).id;
    let room = ok(state, host, {
      action: 'arena.pickTile',
      tileId,
      source: 'host',
    });
    const status = (n: number) => {
      const v = view(room, n);
      return arenaAnswerStatus(
        v,
        v.tiles.find(({ id }) => id === tileId),
        uuid(n),
        false
      );
    };
    expect(status(2)).toEqual({ kind: 'buzz_in' });
    room = ok(room, player(1), { action: 'arena.buzz', tileId });
    room = ok(room, player(2), { action: 'arena.buzz', tileId });
    expect(status(1)).toEqual({ kind: 'your_turn' });
    expect(status(2)).toEqual({ kind: 'buzz_waiting', position: 1 });
  });

  it('ends a buzz-in turn as soon as the answer is drawn, before the room confirms', () => {
    const state = setup(buzzIn);
    const tile = firstTile(state);
    let room = ok(state, host, {
      action: 'arena.pickTile',
      tileId: tile.id,
      source: 'host',
    });
    room = ok(room, player(1), { action: 'arena.buzz', tileId: tile.id });
    const optionId = tile.question.options![1]!.id;
    const drawn = optimisticArenaView(
      view(room, 1),
      { action: 'answer', tileId: tile.id, answer: { optionId } },
      1
    );
    if (drawn?.kind !== 'full') throw new Error('expected a full view');
    const mine = drawn.tiles.find(({ id }) => id === tile.id);
    // The room lists the player as answering until its next read.
    expect(
      mine?.buzzQueue.find(({ userId }) => userId === uuid(1))?.status
    ).toBe('answering');
    expect(arenaAnswerStatus(drawn, mine, uuid(1), false)).toEqual({
      kind: 'buzz_done',
    });
  });
});

describe('arenaRefusalKey', () => {
  const refused = (code: string | undefined, status = 409) => ({
    message: 'Room action failed',
    code,
    status,
  });
  it('names every room refusal code the Meet API forwards', () => {
    for (const code of QUIZ_ARENA_REFUSAL_CODES)
      expect(arenaRefusalKey(refused(code), 'answer'), code).toBe(
        ARENA_REFUSAL_KEYS[code]
      );
    expect(
      arenaRefusalKey(refused(QUIZ_ARENA_REFUSAL.buzzersLocked), 'buzz')
    ).toBe('answer_status.buzz_locked');
    expect(
      arenaRefusalKey(refused(QUIZ_ARENA_REFUSAL.notYourTurn), 'answer')
    ).toBe('answer_status.not_your_turn');
    expect(
      arenaRefusalKey(refused(QUIZ_ARENA_REFUSAL.wagerTooHigh, 400), 'wager')
    ).toBe('answer_status.wager_too_high');
  });

  it('names a closed tile, an ended meeting and full storage', () => {
    expect(
      arenaRefusalKey(refused(QUIZ_ARENA_REFUSAL.tileClosed), 'answer')
    ).toBe('answer_status.tile_closed');
    expect(
      arenaRefusalKey(refused(QUIZ_ARENA_REFUSAL.meetingEnded), 'buzz')
    ).toBe('answer_status.meeting_ended');
    expect(
      arenaRefusalKey(refused(QUIZ_ARENA_REFUSAL.storageFull), 'answer')
    ).toBe('answer_status.storage_full');
  });

  it('leaves host actions and other failures to the generic error', () => {
    expect(arenaRefusalKey(refused(undefined), 'pickTile')).toBe(null);
    // An uncoded conflict has no known cause to name.
    expect(arenaRefusalKey(refused(undefined), 'answer')).toBe(null);
    expect(arenaRefusalKey(refused(undefined, 500), 'answer')).toBe(null);
    expect(arenaRefusalKey(undefined, 'answer')).toBe(null);
  });

  it('gets the code from the room reducer itself', () => {
    const state = setup(buzzIn);
    const tileId = firstTile(state).id;
    let room = ok(state, host, {
      action: 'arena.pickTile',
      tileId,
      source: 'host',
    });
    room = ok(room, host, { action: 'arena.lockBuzzers', locked: true });
    const result = run(room, player(1), { action: 'arena.buzz', tileId });
    expect(result.status).toBe(409);
    expect(result.body).toMatchObject({
      code: QUIZ_ARENA_REFUSAL.buzzersLocked,
    });
    room = ok(room, host, { action: 'arena.skipTile', tileId });
    const optionId = firstTile(state).question.options![0]!.id;
    for (const command of [
      { action: 'arena.buzz', tileId },
      { action: 'arena.answer', tileId, answer: { optionId } },
    ] as const)
      expect(run(room, player(1), command).body).toMatchObject({
        code: QUIZ_ARENA_REFUSAL.tileClosed,
      });
  });
});

describe('terminal and expired answer status', () => {
  it('closes a buzz-in tile for the line once someone answers correctly', () => {
    const state = setup(buzzIn);
    const tile = firstTile(state);
    let room = ok(state, host, {
      action: 'arena.pickTile',
      tileId: tile.id,
      source: 'host',
    });
    room = ok(room, player(1), { action: 'arena.buzz', tileId: tile.id });
    room = ok(room, player(2), { action: 'arena.buzz', tileId: tile.id });
    // The fixture's first tile has correctIndex 0.
    const right = tile.question.options![0]!;
    room = ok(room, player(1), {
      action: 'arena.answer',
      tileId: tile.id,
      answer: { optionId: right.id },
    });
    const status = (n: number) => {
      const v = view(room, n);
      return arenaAnswerStatus(
        v,
        v.tiles.find(({ id }) => id === tile.id),
        uuid(n),
        false
      );
    };
    const solved = view(room, 2).tiles.find(({ id }) => id === tile.id);
    expect(solved?.buzzQueue.map(({ status }) => status)).toEqual([
      'correct',
      'waiting',
    ]);
    // Only the player who answered sees their answer as sent; the player
    // still in line never got a turn, and the controls agree.
    expect(status(1)).toEqual({ kind: 'buzz_done' });
    expect(status(2)).toEqual({ kind: 'closed' });
    expect(status(3)).toEqual({ kind: 'closed' });
    expect(canAnswerArena(status(2))).toBe(false);

    // The winner's pick stays on their screen until reveal.
    const winner = view(room, 1).tiles.find(({ id }) => id === tile.id);
    expect(winner?.myAnswer).toEqual({ optionId: right.id });

    // Unlocked buzzers after a correct answer still offer no turn.
    room = ok(room, host, { action: 'arena.lockBuzzers', locked: false });
    expect(status(3)).toEqual({ kind: 'closed' });
    expect(canBuzzArena(status(3))).toBe(false);
    room = ok(room, player(3), { action: 'arena.buzz', tileId: tile.id });
    expect(status(3)).toEqual({ kind: 'closed' });
  });

  it('enables each control only for the status that invites it', () => {
    expect(canAnswerArena({ kind: 'answer_now', team: false })).toBe(true);
    expect(canAnswerArena({ kind: 'answered', team: false })).toBe(true);
    expect(canAnswerArena({ kind: 'your_turn' })).toBe(true);
    for (const kind of [
      'wager',
      'buzz_in',
      'buzz_done',
      'locked',
      'expired',
      'closed',
    ] as const)
      expect(canAnswerArena({ kind } as never), kind).toBe(false);
    expect(canAnswerArena(null)).toBe(false);
    expect(canBuzzArena({ kind: 'buzz_in' })).toBe(true);
    expect(canBuzzArena({ kind: 'buzz_locked' })).toBe(false);
    expect(canBuzzArena({ kind: 'expired' })).toBe(false);
  });

  it('stops inviting a typed answer once the countdown has run out', () => {
    expect(expireArenaStatus({ kind: 'answer_now', team: false })).toEqual({
      kind: 'expired',
    });
    // The room takes a buzz at any time and the host can judge a spoken
    // answer, so the buzz line stays open and a late turn is answered aloud.
    expect(expireArenaStatus({ kind: 'buzz_in' })).toEqual({ kind: 'buzz_in' });
    expect(expireArenaStatus({ kind: 'buzz_waiting', position: 1 })).toEqual({
      kind: 'buzz_waiting',
      position: 1,
    });
    expect(expireArenaStatus({ kind: 'your_turn' })).toEqual({
      kind: 'answer_aloud',
    });
    expect(canBuzzArena(expireArenaStatus({ kind: 'buzz_in' }))).toBe(true);
    expect(canAnswerArena({ kind: 'answer_aloud' })).toBe(false);
    // A bonus wager after time is up could never be answered, except on a
    // buzz-in tile, where the wager is what lets the player buzz.
    expect(expireArenaStatus({ kind: 'wager' })).toEqual({ kind: 'expired' });
    expect(expireArenaStatus({ kind: 'wager' }, true)).toEqual({
      kind: 'wager',
    });
    expect(
      expireArenaStatus({ kind: 'answer_now', team: false }, true)
    ).toEqual({ kind: 'expired' });
    // An answer on record is locked in by the timer.
    expect(expireArenaStatus({ kind: 'answered', team: false })).toEqual({
      kind: 'locked',
    });
    expect(
      canAnswerArena(expireArenaStatus({ kind: 'answered', team: true }))
    ).toBe(false);
    expect(expireArenaStatus(null)).toBeNull();
  });
});

describe('bonus tile answer status', () => {
  it('closes a decided bonus buzz-in tile for a player who placed no wager', () => {
    const state = setup(buzzIn);
    const bonus = arena(state).tiles.find(({ isBonusWager }) => isBonusWager)!;
    let room = ok(state, host, {
      action: 'arena.pickTile',
      tileId: bonus.id,
      source: 'host',
    });
    const status = (n: number) => {
      const v = view(room, n);
      return arenaAnswerStatus(
        v,
        v.tiles.find(({ id }) => id === bonus.id),
        uuid(n),
        false
      );
    };
    expect(status(2)).toEqual({ kind: 'wager' });
    room = ok(room, player(1), {
      action: 'arena.wager',
      tileId: bonus.id,
      amount: 0,
    });
    room = ok(room, player(1), { action: 'arena.buzz', tileId: bonus.id });
    room = ok(room, player(1), {
      action: 'arena.answer',
      tileId: bonus.id,
      answer: { text: 'RecursionError' },
    });
    room = ok(room, host, {
      action: 'arena.judge',
      tileId: bonus.id,
      userId: uuid(1),
      correct: true,
    });
    // Nobody else gets a turn, so nobody else is asked for a wager.
    expect(status(2)).toEqual({ kind: 'closed' });
  });
});

describe('final round answer status', () => {
  it('tells a player who missed the final wager that they sit out the answer', () => {
    let state = setup(allAnswer);
    for (const tile of arena(state).tiles) {
      state = ok(state, host, {
        action: 'arena.pickTile',
        tileId: tile.id,
        source: 'host',
      });
      state = ok(state, host, { action: 'arena.revealTile', tileId: tile.id });
    }
    state = ok(state, host, { action: 'arena.startFinalRound' });
    const finalId = arena(state).finalTile!.id;
    state = ok(state, player(1), {
      action: 'arena.wager',
      tileId: finalId,
      amount: 0,
    });
    state = ok(state, host, {
      action: 'arena.startFinalRound',
      stage: 'answer',
    });
    const status = (n: number) => {
      const v = view(state, n);
      return arenaAnswerStatus(v, v.finalTile ?? undefined, uuid(n), false);
    };
    expect(status(1)).toEqual({ kind: 'answer_now', team: false });
    expect(status(2)).toEqual({ kind: 'final_missed' });
    expect(canAnswerArena(status(2))).toBe(false);
  });
});
