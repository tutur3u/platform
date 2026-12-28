import type { QueryClient } from '@tanstack/react-query';
import type { Erased } from '../../data/erase-types';
import { forgetBubbleFiles } from '../bubble';
import { forgetErasedWords } from '../components/conversation-session';
import { forgetKept } from '../components/undo-kept';
import { forgetErasedSpoken } from '../spoken';
import { forgetErasedItems } from '../window-chat';
import { forgetDiagrams } from './diagrams';
import { recordDrafts } from './record-drafts';
import { emptyWords } from './word-memory';

/** The last deletion this window has handled, once it has heard from Lumen. */
let handled: string | undefined;
/** A window that saves something before it has heard has nothing to rely on, so all that comes after this counts as new. */
export const heardErasure = () => handled ??= '';

/**
 * Runs in every open window once it hears that a record was deleted for good, whichever window deleted it.
 * Nothing that was read before may stay on screen or in memory.
 */
export async function forgetErased(client: QueryClient, erased: Erased) {
  if (erased.stamp === handled) return;
  const first = handled === undefined;
  handled = erased.stamp;
  // It was deleted before Lumen started, and so before this window opened.
  if (first && !erased.records.length && !erased.chats.length) return;
  forgetDiagrams();
  emptyWords();
  forgetErasedWords(erased.chats, erased.records);
  forgetErasedSpoken(erased.chats);
  forgetBubbleFiles(erased.records);
  forgetErasedItems(erased);
  forgetKept();
  for (const id of erased.records) {
    recordDrafts.drop(id);
    recordDrafts.drop(`fact:${id}`);
    // One that is still shown, or tagged for a question, would keep what was read until Lumen answers, and longer without an answer.
    for (const query of client.getQueryCache().findAll({ queryKey: ['record', id] })) query.reset();
  }
  client.removeQueries({ type: 'inactive' });
  await client.invalidateQueries();
}
