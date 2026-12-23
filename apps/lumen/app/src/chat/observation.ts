import type { Store } from '../db/store';
import { LumenError } from '../errors';
import type { SkillFit } from '../studio/builtin';
import { selectedVersions, studioContext } from '../studio/context';
import { drafts } from './drafts';
import type { ChatObservation } from './types';

/** Run in one SQLite snapshot with the history, prompt read or replacement it protects. */
export function checkChat(store: Store, id: string, observed: ChatObservation) {
  const draft = drafts(store).get(id);
  const thread = draft ? { scope: JSON.stringify(draft.thread.scope) } : store.db.query('SELECT scope FROM chat_threads WHERE id = ?').get(id) as { scope: string } | null;
  if (!thread || thread.scope !== JSON.stringify(observed.scope)) throw new LumenError('chat_stale', 409);
  const last = store.db.query(`SELECT id, created_at AS createdAt FROM chat_turns
    WHERE thread_id = ? AND receipt_for IS NULL ORDER BY seq DESC LIMIT 1`).get(id) as ChatObservation['latest'];
  if (last?.id !== observed.latest?.id || last?.createdAt !== observed.latest?.createdAt) {
    throw new LumenError('chat_stale', 409);
  }
  const selected = selectedVersions(store, id);
  if (selected.some((item) => !observed.studio.some((seen) => seen.id === item.id && seen.updatedAt === item.updatedAt))) {
    throw new LumenError('chat_studio_stale', 409);
  }
  return selected;
}

/** A revocation narrows this request permanently, including between outline and answer. */
export function chatGuard(store: Store, id: string, observed: ChatObservation) {
  let allowed = observed;
  return (answer = false, fit?: SkillFit) => store.db.transaction(() => {
    allowed = { ...allowed, studio: checkChat(store, id, allowed) };
    return answer ? studioContext(store, id, fit) : '';
  })();
}
