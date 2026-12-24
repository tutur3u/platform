import type { QueryClient } from '@tanstack/react-query';
import type { RunningAnswer } from '../../chat/types';
import { heldBack } from '../../generate/chosen-model';
import { ApiError } from '../api';
import { chatQuery } from '../chat-api';
import { TAGS_MOST } from '../../chat-tags/sent';
import { againFromBox, besideTags, type BoxTag, isAbout, itemsOf, joinTags, usedTags } from '../lib/box-tags';
import type { OutgoingMessage } from './conversation-pending';
import { QUESTION_LIMIT } from './conversation-text';

/** What a model searched for is shown while it answers. A question that failed can stay for long. What went to the web stays to be seen, unless it came from a record. */
export const withoutWords = (message: OutgoingMessage): OutgoingMessage => !message.steps ? message
  : { ...message, steps: message.steps.map((step) => step.lookup && (!step.lookup.web || step.lookup.once) ? { ...step, lookup: { ...step.lookup, words: undefined } } : step) };

type Asked = Pick<OutgoingMessage, 'question' | 'tags' | 'provider' | 'model'>;
/** Who answers next, as the box shows it. */
export interface Answers { provider?: string; model?: string }

export const withTags = (tags?: readonly BoxTag[]) => tags?.length ? { tags: [...tags] } : {};
/** Words that go back into the box, with those of their question's tags that stand in them. */
export const wordsBack = (text: string, tags?: readonly BoxTag[]) => ({ text, ...withTags(usedTags(text, tags?.filter((tag) => !isAbout(tag)))) });

/**
 * What a question is with `words` and their tags behind it. Nothing when they do not fit, or when the box told the person
 * about another model than the one that has the question.
 */
export function withMore(live: Asked, words: string, tags: readonly BoxTag[], to?: Answers) {
  // A record that the box is about, without words of its own, begins a question. It is never a part of one.
  if (!words.trim() || tags.some(isAbout) || (to && againFromBox({ ...live, tags }, to))) return undefined;
  const more = besideTags(words.trim(), tags, live.tags ?? []);
  const [question, all] = [`${live.question}\n\n${more.text}`, joinTags(live.tags ?? [], more.tags)];
  return question.length <= QUESTION_LIMIT && itemsOf(all).length <= TAGS_MOST ? { text: more.text, question, tags: live.tags || all.length ? all : undefined } : undefined;
}

/** After words were added, the question was with Lumen before and may have gone out. So no reason may say that nothing was sent. */
export function afterAdding(error: unknown) {
  if (!(error instanceof ApiError) || !heldBack(error.code)) return error;
  return new ApiError(error.code === 'chat_tag_organization' ? 'chat_added_organization' : error.code === 'chat_tag_room' ? 'chat_added_room' : error.code.startsWith('chat_tag_') ? 'chat_added_tag' : 'chat_added');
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
