import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  quizArenaMutationSchema,
  quizArenaRoomCommandSchema,
} from './room-quiz-arena';
import {
  arena,
  host,
  ok,
  player,
  run,
  setup,
  uuid,
} from './room-quiz-arena.fixtures';

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-11-18T10:00:00Z'));
});
afterEach(() => vi.useRealTimers());

describe('reveals named for an earlier game', () => {
  /** Plays the board up to the final answer, the stage a host can stop. */
  function toFinalAnswer(state: ReturnType<typeof setup>) {
    let next = ok(state, host, { action: 'arena.startFinalRound' });
    next = ok(next, host, { action: 'arena.startFinalRound', stage: 'answer' });
    expect(arena(next).phase).toBe('final_answer');
    return next;
  }

  it('parses an expected epoch on a browser reveal and keeps setup strict', () => {
    const tileId = uuid(5);
    const expectedEpoch = uuid(9);
    expect(
      quizArenaMutationSchema.safeParse({
        action: 'revealTile',
        tileId,
        expectedEpoch,
      }).success
    ).toBe(true);
    expect(
      quizArenaRoomCommandSchema.safeParse({
        action: 'arena.revealTile',
        tileId,
        expectedEpoch,
      }).data
    ).toEqual({ action: 'revealTile', tileId, expectedEpoch });
    expect(
      quizArenaMutationSchema.safeParse({
        action: 'skipTile',
        tileId,
        expectedEpoch,
      }).success
    ).toBe(false);
  });

  it('refuses a stale final reveal after a reset reached the same final tile, changing nothing', () => {
    let state = toFinalAnswer(
      setup({ answerMode: 'all_answer', playMode: 'individual' })
    );
    const finalId = arena(state).finalTile!.id;
    const stale = arena(state).epoch;
    state = ok(state, host, { action: 'arena.reset' });
    state = toFinalAnswer(state);
    expect(arena(state).finalTile!.id).toBe(finalId);
    expect(arena(state).epoch).not.toBe(stale);

    const before = JSON.stringify(arena(state));
    const refused = run(state, host, {
      action: 'arena.revealTile',
      tileId: finalId,
      expectedEpoch: stale,
    });
    expect(refused.status).toBe(409);
    expect(refused.body).toEqual({ error: 'quiz_arena_board_changed' });
    expect(JSON.stringify(arena(refused.state))).toBe(before);
    expect(arena(refused.state).phase).toBe('final_answer');

    state = ok(state, host, {
      action: 'arena.revealTile',
      tileId: finalId,
      expectedEpoch: arena(state).epoch,
    });
    expect(arena(state).phase).toBe('ended');
  });

  it('refuses a stale board reveal after a reset picked the same tile again', () => {
    let state = setup({ answerMode: 'all_answer', playMode: 'individual' });
    const tileId = arena(state).tiles[0]!.id;
    state = ok(state, host, { action: 'arena.pickTile', tileId });
    const stale = arena(state).epoch;
    state = ok(state, host, { action: 'arena.reset' });
    state = ok(state, host, { action: 'arena.pickTile', tileId });

    const before = JSON.stringify(arena(state));
    const refused = run(state, host, {
      action: 'arena.revealTile',
      tileId,
      expectedEpoch: stale,
    });
    expect(refused.status).toBe(409);
    expect(JSON.stringify(arena(refused.state))).toBe(before);
    expect(arena(refused.state).activeTileId).toBe(tileId);
  });

  it('still refuses reveals from participants, whatever epoch they name', () => {
    let state = setup({ answerMode: 'all_answer', playMode: 'individual' });
    const tileId = arena(state).tiles[0]!.id;
    state = ok(state, host, { action: 'arena.pickTile', tileId });
    expect(
      run(state, player(1), {
        action: 'arena.revealTile',
        tileId,
        expectedEpoch: arena(state).epoch,
      }).status
    ).toBe(403);
  });
});
