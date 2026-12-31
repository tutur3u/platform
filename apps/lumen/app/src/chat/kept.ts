import { z } from 'zod';
import type { Store } from '../db/store';
import { LumenError } from '../errors';
import { redactStoredText } from '../secrets/redact';
import type { ChatStore } from './store';

/** The service that the desktop app asks by itself. No other name is taken here. */
export const KEPT_PROVIDER = 'rmit-val';

const schema = z.strictObject({
  question: z.string().trim().min(1).max(20_000),
  answer: z.string().max(600_000).refine((text) => text.trim().length > 0),
  model: z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,119}$/),
  /** The message it is asked in the place of. */
  replace: z.uuid().optional(),
  /** The last message that the app saw when the question was sent. */
  latest: z.strictObject({ id: z.uuid(), createdAt: z.int() }).nullable(),
});

/**
 * Keeps an answer that the desktop app got itself. No model is asked, nothing is learned from it, and it names no record.
 * The app gives the same one again when it doesn't know whether it arrived, and then the chat stays as it is.
 */
export function keepAnswer(store: Store, chats: ChatStore, id: string, body: unknown) {
  const input = schema.safeParse(body);
  if (!input.success) throw new LumenError('invalid_request');
  const { question, answer, model, replace, latest } = input.data;
  chats.get(id);
  const last = store.db.query(`SELECT id, created_at AS createdAt, question, answer, provider, model FROM chat_turns
    WHERE thread_id = ? AND receipt_for IS NULL ORDER BY seq DESC LIMIT 1`).get(id) as
    { id: string; createdAt: number; question: string; answer: string; provider: string; model: string } | null;
  if (last?.id !== latest?.id || last?.createdAt !== latest?.createdAt) {
    if (last?.provider === KEPT_PROVIDER && last.model === redactStoredText(model)
      && last.question === redactStoredText(question) && last.answer === redactStoredText(answer)) return { ok: true };
    // What came in between isn't replaced. Without a place of its own the answer goes to the end.
    if (replace) throw new LumenError('chat_stale', 409);
  }
  chats.append(id, { question, answer, provider: KEPT_PROVIDER, model, sources: [] }, { replace }, 'off');
  return { ok: true };
}
