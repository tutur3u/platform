import 'server-only';

import { MAX_VISION_BOARD_REQUEST_BYTES } from '@tuturuuu/utils/vision-request-policy';
import {
  BadBoard,
  type Board,
  cleaned,
  isUuid,
  MOST,
  photosOf,
  readBoard,
  writeBoard,
} from '@tuturuuu/vision-core/board';
import { z } from 'zod';
import { visionAsk } from './db';
import { readBytes, type VisionRequest } from './http';
import { VisionError, visionJson } from './response';

const revision = z.int().min(1).max(2_147_483_646);
const when = z.iso.datetime();
const boardInput = z.strictObject({
  title: z.string().max(MOST.boardTitle),
  content: z.string().max(MOST.content),
  created_at: when,
  changed_at: when,
  revision: revision.optional(),
});
const stepInput = z.strictObject({ revision });

async function readInput<Schema extends z.ZodType>(
  schema: Schema,
  request: Request,
  most: number
): Promise<z.output<Schema>> {
  const bytes = await readBytes(request, most);
  let value: unknown;
  try {
    value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    throw new VisionError('invalid');
  }
  const result = schema.safeParse(value);
  if (!result.success) throw new VisionError('invalid');
  return result.data;
}

/** Only a text that the app itself would write, so it comes back unchanged. */
function readContent(content: string): Board {
  let board: Board;
  try {
    board = readBoard(content);
  } catch (error) {
    if (!(error instanceof BadBoard)) throw error;
    const why = { newer: 'too_new', broken: 'invalid', 'too-large': 'too_large' };
    throw new VisionError(why[error.why] as 'too_new' | 'invalid' | 'too_large');
  }
  if (writeBoard(board) !== content) throw new VisionError('invalid');
  return board;
}

type BoardParams = { wsId: string; boardId: string };
const who = ({ wsId, actorId }: { wsId: string; actorId: string }) => ({
  p_ws_id: wsId,
  p_actor: actorId,
});

/** 50 at a time, in the order of their IDs. */
export async function listBoards(context: VisionRequest<{ wsId: string }>) {
  const after = context.request.nextUrl.searchParams.get('after');
  if (after !== null && !isUuid(after)) throw new VisionError('invalid');
  const { boards } = await visionAsk<{ boards: { id: string }[] }>(
    'vision_list_boards',
    { ...who(context), p_after: after }
  );
  const next = boards.length < 50 ? null : (boards.at(-1)?.id ?? null);
  return visionJson({ boards, next });
}

export async function readOneBoard(context: VisionRequest<BoardParams>) {
  const { board } = await visionAsk<{ board: object }>('vision_read_board', {
    ...who(context),
    p_id: context.params.boardId,
  });
  return visionJson({ board });
}

export async function putBoard(context: VisionRequest<BoardParams>) {
  const given = await readInput(
    boardInput,
    context.request,
    MAX_VISION_BOARD_REQUEST_BYTES
  );
  if (cleaned(given.title) !== given.title) throw new VisionError('invalid');
  const read = readContent(given.content);
  const { board } = await visionAsk<{ board: object }>('vision_put_board', {
    ...who(context),
    p_id: context.params.boardId,
    p_title: given.title,
    p_content: given.content,
    p_format: read.format,
    p_photos: photosOf(read),
    p_created_at: given.created_at,
    p_changed_at: given.changed_at,
    p_revision: given.revision ?? null,
  });
  return visionJson({ board });
}

export async function stepBoard(
  context: VisionRequest<BoardParams>,
  step: 'trash' | 'restore' | 'erase'
) {
  const given = await readInput(stepInput, context.request, 1_000);
  const done = await visionAsk('vision_step', {
    ...who(context),
    p_id: context.params.boardId,
    p_step: step,
    p_revision: given.revision,
  });
  return visionJson({ revision: done.revision });
}
