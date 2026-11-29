import 'server-only';

import {
  arenaBoardInputSchema,
  arenaQuestionInputSchema,
  MAX_ARENA_TIERS,
} from '@tuturuuu/realtime/meet/room-quiz-arena';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import type { Json } from '@tuturuuu/types';
import { z } from 'zod';
import { MeetCallAccessError } from '../lib/call-access';
import {
  type bankActionSchema,
  bankListRow,
} from '../tools/question-bank/schema';
import { callRoomService, type SignedInMeetCallAccess } from './room-service';

type Action = z.output<typeof bankActionSchema>;
const PAGE_SIZE = 25;

export async function runQuestionBankAction(
  access: SignedInMeetCallAccess,
  command: Action
) {
  // An invite, a workspace role alone, or a guest identity cannot access
  // authoring content from a call. The room validates current host authority.
  if (!access.canReadWorkspace)
    throw new MeetCallAccessError(403, 'Question bank permission required');
  await callRoomService(access, { action: 'arena.authorize' });

  const db = await createAdminClient({ noCookie: true });
  const privateDb = db.schema('private');
  async function operate(operation: string, payload: Json) {
    const { data, error } = await privateDb.rpc('operate_meet_question_bank', {
      p_meeting_id: access.meeting.id,
      p_ws_id: access.meeting.ws_id,
      p_actor_id: access.user.id,
      p_action: operation,
      p_input: payload,
    });
    if (error?.code === '42501')
      throw new MeetCallAccessError(403, 'Question bank permission required');
    if (error) throw new MeetCallAccessError(503, 'Question bank unavailable');
    return data;
  }

  switch (command.action) {
    case 'bank_list': {
      const rows = z
        .array(bankListRow)
        .parse(await operate('list', command.filter));
      const bankRows = rows.slice(0, PAGE_SIZE);
      return {
        bankRows,
        bankNext: rows.length > PAGE_SIZE ? bankRows.at(-1)?.id : undefined,
      };
    }
    case 'bank_save':
      await operate('save', { entries: command.entries });
      return { ok: true };
    case 'bank_edit':
    case 'bank_delete': {
      const operation = command.action === 'bank_edit' ? 'edit' : 'delete';
      if ((await operate(operation, command)) !== true)
        throw new MeetCallAccessError(409, 'The question has changed');
      return { ok: true };
    }
    case 'bank_read': {
      const [bankQuestion] = z
        .array(arenaQuestionInputSchema)
        .parse(await operate('read', { ids: [command.id] }));
      if (!bankQuestion)
        throw new MeetCallAccessError(404, 'Question not found');
      return { bankQuestion };
    }
    case 'bank_reuse': {
      const questions = z
        .array(arenaQuestionInputSchema)
        .parse(await operate('read', { ids: command.ids }));
      if (questions.length !== command.ids.length)
        throw new MeetCallAccessError(
          409,
          'A selected question is unavailable'
        );
      const categories = Array.from(
        { length: Math.ceil(questions.length / MAX_ARENA_TIERS) },
        (_, index) =>
          index ? `${command.category} ${index + 1}` : command.category
      );
      const board = arenaBoardInputSchema.parse({
        title: command.title,
        categories,
        tiles: questions.map((question, index) => ({
          question,
          categoryIndex: Math.floor(index / MAX_ARENA_TIERS),
          tierIndex: index % MAX_ARENA_TIERS,
        })),
      });
      return callRoomService<{ ok: true; seq: number }>(access, {
        action: 'arena.setup',
        board,
        config: command.config,
      });
    }
  }
}
