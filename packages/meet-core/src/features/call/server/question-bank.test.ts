import { beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ room: vi.fn(), rpc: vi.fn() }));
vi.mock('server-only', () => ({}));
vi.mock('./room-service', () => ({ callRoomService: mocks.room }));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => ({ schema: () => ({ rpc: mocks.rpc }) }),
}));
vi.mock('../lib/call-access', () => ({
  MeetCallAccessError: class extends Error {
    constructor(
      public status: number,
      message: string
    ) {
      super(message);
    }
  },
}));

import { bankArenaTile } from '../tools/question-bank/sources';
import { bankActionSchema } from '../tools/question-bank/schema';
import { runQuestionBankAction } from './question-bank';
import type { SignedInMeetCallAccess } from './room-service';
import {
  host,
  room,
  run,
  view,
  uuid,
} from '../../../../../realtime/src/meet/room-quiz-arena.fixtures';

const access = {
  canReadWorkspace: true,
  meeting: { id: uuid(901), ws_id: uuid(900) },
  user: { id: uuid(902) },
} as SignedInMeetCallAccess;
const question = {
  type: 'single_choice',
  question: 'What is 2 + 2?',
  options: ['4', '5'],
  correctIndex: 0,
  explanation: 'Addition',
};
const id = uuid(903);
const reuse = bankActionSchema.parse({
  action: 'bank_reuse',
  ids: [id],
  title: 'Question bank',
  category: 'Questions',
  config: { answerMode: 'all_answer', playMode: 'individual' },
});

beforeEach(() => {
  vi.resetAllMocks();
  mocks.room.mockResolvedValue({ ok: true });
});

it('blocks attendees and invite-only users before storage access', async () => {
  await expect(
    runQuestionBankAction({ ...access, canReadWorkspace: false }, reuse)
  ).rejects.toMatchObject({ status: 403 });
  expect(mocks.room).not.toHaveBeenCalled();
  mocks.room.mockRejectedValue({ status: 403 });
  await expect(runQuestionBankAction(access, reuse)).rejects.toMatchObject({
    status: 403,
  });
  expect(mocks.rpc).not.toHaveBeenCalled();
});

it('requires the workspace permission even for a room host', async () => {
  mocks.rpc.mockResolvedValue({ data: null, error: { code: '42501' } });
  await expect(runQuestionBankAction(access, reuse)).rejects.toMatchObject({
    status: 403,
  });
  expect(mocks.room).toHaveBeenCalledExactlyOnceWith(access, {
    action: 'arena.authorize',
  });
});

it('refuses a missing or foreign selection without creating a board', async () => {
  mocks.rpc.mockResolvedValue({ data: [], error: null });
  await expect(runQuestionBankAction(access, reuse)).rejects.toMatchObject({
    status: 409,
  });
  expect(mocks.room).toHaveBeenCalledTimes(1);
});

it('passes a saved key directly into Arena and redacts it in the attendee projection', async () => {
  mocks.rpc.mockResolvedValue({ data: [question], error: null });
  expect(await runQuestionBankAction(access, reuse)).toEqual({ ok: true });
  expect(mocks.rpc).toHaveBeenCalledWith('operate_meet_question_bank', {
    p_meeting_id: access.meeting.id,
    p_ws_id: access.meeting.ws_id,
    p_actor_id: access.user.id,
    p_action: 'read',
    p_input: { ids: [id] },
  });
  const result = run(room(1), host, mocks.room.mock.calls[1]?.[1]);
  expect(result.status).toBeUndefined();
  const hostView = view(result.state, 0, true);
  const tile = hostView.tiles[0]!;
  expect(bankArenaTile(tile)).toEqual(question);
  const opened = run(result.state, host, {
    action: 'arena.pickTile',
    tileId: tile.id,
  });
  expect(opened.status).toBeUndefined();
  const attendeeTile = view(opened.state, 1).tiles[0];
  expect(attendeeTile?.question?.question).toBe(question.question);
  expect(attendeeTile?.reveal).toBeNull();
  expect(JSON.stringify(attendeeTile)).not.toContain(question.explanation);
});
