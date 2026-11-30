import { describe, expect, it } from 'vitest';
import { createMeetPresence } from './room';
import { MEET_CLASS_COHOST_SCOPE } from './room-admins';
import { board, player, room, uuid } from './room-quiz-arena.fixtures';
import { roomService } from './room-service';

// A participant manager the creator never granted, and a granted room admin
// (the token the room acts with carries the room-admin scope).
const manager = {
  ...player(7),
  scopes: [...player(7).scopes, 'participants:manage'],
};
const admin = {
  ...player(8),
  scopes: [...player(8).scopes, MEET_CLASS_COHOST_SCOPE],
};

function present() {
  const state = room(1);
  for (const actor of [manager, admin])
    state.presence[actor.userId] = createMeetPresence(
      actor,
      '2026-11-18T00:00:00Z'
    );
  return state;
}

describe('polls and Quiz Arena follow the room-admin rule', () => {
  it('lets a granted room admin create a poll and refuses a participant manager', () => {
    const create = {
      action: 'poll.create',
      anonymous: true,
      definition: { type: 'open_text', question: 'What helped?' },
    };
    expect(roomService(present(), manager, create).status).toBe(403);
    const created = roomService(present(), admin, create);
    expect(created.status ?? 200).toBe(200);
    expect(created.state.polls).toHaveLength(1);
  });

  it('lets a granted room admin set up Quiz Arena and refuses a participant manager', () => {
    const setup = {
      action: 'arena.setup',
      board: board(),
      config: { answerMode: 'all_answer', playMode: 'individual' },
    };
    expect(roomService(present(), manager, setup).status).toBe(403);
    const ready = roomService(present(), admin, setup);
    expect(ready.status ?? 200).toBe(200);
    expect(ready.state.quizArena).toBeDefined();
    expect(uuid(8)).toBe(admin.userId);
  });
});
