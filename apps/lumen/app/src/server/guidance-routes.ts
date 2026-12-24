import { z } from 'zod';
import { answerRepeats, repeatAnswers } from '../chat/repeat-answers';
import { LumenError } from '../errors';
import { applySchema, generateSchema, type GuidanceService, undoSchema } from '../guidance/service';
import { repeatOf } from '../domain/repeat';
import { nextTime, onOrAfter } from '../domain/repeat-dates';
import { localToday } from '../domain/repeat-records';
import type { Store } from '../db/store';
import { occurrences } from '../guidance/repeats';
import type { Route } from './router';
import { returning } from '../secrets/hidden';

function valid<T extends z.ZodType>(schema: T, value: unknown): z.infer<T> {
  const result = schema.safeParse(value);
  if (!result.success) throw new LumenError('invalid_request');
  return result.data;
}
const range = z.object({ from: z.iso.date(), to: z.iso.date() });
const answer = z.strictObject({ keys: z.array(z.string().min(1).max(200)).min(1).max(50), restore: z.boolean().optional() });

/** Next steps and facts for one record. Reading them never calls a model; only `generate` does. */
export function guidanceRoutes(guidance: GuidanceService, store: Store): Route[] {
  const path = '/api/records/:id/guidance';
  return [
    { method: 'GET', path: '/api/repeats', handle: ({ query }) => {
      const { from, to } = valid(range, { from: query.get('from'), to: query.get('to') });
      if (to < from || Date.parse(to) - Date.parse(from) > 100 * 86_400_000) throw new LumenError('invalid_request');
      return { items: occurrences(store, from, to) };
    } },
    /** Offers in chats that were used or put away. Their messages have no record to keep it with. */
    { method: 'GET', path: '/api/repeats/answers', handle: () => ({ keys: repeatAnswers(store) }) },
    { method: 'POST', path: '/api/repeats/answers', bodyLimit: 16_384, handle: ({ body }) => {
      const { keys, restore } = valid(answer, body);
      answerRepeats(store, keys, restore);
      return { ok: true };
    } },
    /** The next day of a stored repeat, for showing. */
    { method: 'GET', path: '/api/repeats/next', handle: ({ query }) => {
      const repeat = repeatOf(valid(z.string().max(2_000), query.get('value')));
      if (!repeat) throw new LumenError('invalid_request');
      const time = nextTime(repeat, Date.now());
      return { day: time?.day ?? onOrAfter(repeat, localToday()), time: time?.time ?? null };
    } },
    { method: 'GET', path, handle: ({ params }) => guidance.read(params.id!) },
    { method: 'POST', path: `${path}/generate`, bodyLimit: 1_024, handle: async ({ params, body }) => {
      await guidance.generate(params.id!, valid(generateSchema, body));
      return { ok: true };
    } },
    { method: 'POST', path: `${path}/dismiss`, bodyLimit: 16_384, handle: ({ params, body }) => {
      const { keys, restore } = valid(answer, body);
      guidance.dismiss(params.id!, keys, restore);
      return { ok: true };
    } },
    { method: 'POST', path: `${path}/apply`, bodyLimit: 32_768, handle: ({ params, body }) => {
      const input = valid(applySchema, body);
      const undo = guidance.apply(params.id!, input);
      // Marked as done, a repeating task goes on to its next day.
      const data = input.do === 'set' && input.field === 'done' && input.value === true ? store.getRecord(input.record).data : null;
      return { undo, next: data && data.done !== true ? data.due_date : null };
    } },
    { method: 'POST', path: `${path}/undo`, bodyLimit: 16_384, handle: ({ params, query, body }) => {
      returning(query, () => guidance.undo(params.id!, valid(undoSchema, body)));
      return { ok: true };
    } },
  ];
}
