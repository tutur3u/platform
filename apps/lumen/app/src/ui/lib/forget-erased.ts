import type { QueryClient } from '@tanstack/react-query';
import type { Erased } from '../../data/erase-types';
import { forgetErasedWords } from '../components/conversation-session';
import { forgetErasedItems } from '../window-chat';
import { forgetDiagrams } from './diagrams';
import { recordDrafts } from './record-drafts';
import { emptyWords } from './word-memory';

/** The last deletion this window has handled. */
let handled = '';

/**
 * Runs in every open window once it hears that a record was deleted for good, whichever window deleted it.
 * Nothing that was read before may stay on screen or in memory.
 */
export async function forgetErased(client: QueryClient, erased: Erased) {
  // Empty before the first deletion, and again after Lumen started anew.
  if (!erased.stamp || erased.stamp === handled) return;
  handled = erased.stamp;
  forgetDiagrams();
  emptyWords();
  forgetErasedWords(erased.chats);
  forgetErasedItems(erased);
  for (const id of erased.records) {
    recordDrafts.drop(id);
    recordDrafts.drop(`fact:${id}`);
  }
  client.removeQueries({ type: 'inactive' });
  await client.invalidateQueries();
}
