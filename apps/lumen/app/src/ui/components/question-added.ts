import type { QueryClient } from '@tanstack/react-query';
import type { RunningAnswer } from '../../chat/types';
import { heldBack } from '../../generate/chosen-model';
import { ApiError } from '../api';
import { chatQuery } from '../chat-api';

/** After words were added, the question was with Lumen before and may have gone out. So no reason may say that nothing was sent. */
export function afterAdding(error: unknown) {
  if (!(error instanceof ApiError) || !heldBack(error.code)) return error;
  return new ApiError(error.code === 'chat_tag_organization' ? 'chat_added_organization' : error.code === 'chat_tag_room' ? 'chat_added_room' : 'chat_added');
}

/** The newest answer that is stored, as Lumen has it now. Undefined also when that cannot be read. */
export async function lastTurn(client: QueryClient, chat: string) {
  const query = chatQuery(chat);
  await client.cancelQueries({ queryKey: query.queryKey });
  return (await client.fetchQuery({ ...query, staleTime: 0, retry: false }).catch(() => undefined))?.turns.at(-1);
}

/** What of `more` was not answered, when the question was at the moment it was written. Undefined when nothing of the question was. */
export async function unanswered(client: QueryClient, chat: string, { question, latest }: Pick<RunningAnswer, 'question' | 'latest'>, more: readonly string[]) {
  const last = await lastTurn(client, chat);
  if (!last || last.createdAt === latest?.createdAt) return undefined;
  const at = more.findLastIndex((_, index) => [question, ...more.slice(0, index + 1)].join('\n\n') === last.question) + 1;
  return at || last.question === question ? more.slice(at) : undefined;
}
