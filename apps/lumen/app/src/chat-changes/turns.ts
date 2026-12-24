import type { ChatScope } from '../chat/types';
import type { Store } from '../db/store';
import { LumenError } from '../errors';

export interface Turn { id: string; threadId: string; question: string; answer: string; provider: string; model: string; seq: number; createdAt: number; scope: ChatScope; archived: boolean }

/** What a chat may use now. */
export function scopeOf(store: Store, threadId: string): ChatScope {
  const row = store.db.query('SELECT scope FROM chat_threads WHERE id = ?').get(threadId) as { scope: string } | null;
  return row ? JSON.parse(row.scope) as ChatScope : { kind: 'all' };
}

/** A message of a chat as it is stored now. One that was replaced is only kept for its receipts. */
export function turnOf(store: Store, threadId: string, turnId: string): Turn {
  const row = store.db.query(`SELECT c.id, c.thread_id AS threadId, c.question, c.answer, c.provider, c.model, c.seq, c.created_at AS createdAt, c.receipt_for, t.scope
    FROM chat_turns c JOIN chat_threads t ON t.id = c.thread_id WHERE c.id = ? AND t.id = ?`).get(turnId, threadId) as (Omit<Turn, 'scope' | 'archived'> & { scope: string; receipt_for: string | null }) | null;
  if (!row) throw new LumenError('not_found', 404);
  const { receipt_for, scope, ...turn } = row;
  return { ...turn, scope: JSON.parse(scope) as ChatScope, archived: receipt_for !== null };
}
