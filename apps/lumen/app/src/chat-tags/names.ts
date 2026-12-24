import { writtenIn } from '../chat-asks/words';
import type { ChatActivity } from '../chat/types';
import type { Store } from '../db/store';
import { redactStoredText } from '../secrets/redact';
import { notesOf, tagsUsed } from './note';

/** What stands in the place of a name. It does not say what was there. */
const GONE = '…';
/** A shorter name is part of too many sentences to look for it anywhere but at its own place. */
const SHORT = 3;
interface Asked { question: string; activity?: unknown }

/**
 * Takes the names of tagged items out of questions that go to a model for something else than their answer, such as for the
 * name of the chat or to look for facts. A tag was made for the answer. It takes out the words of the tags, and the same
 * names wherever these questions have them, also the names the items have now.
 */
export function withoutTagged(store: Store, asked: readonly Asked[]): string[] {
  const names = new Set<string>();
  for (const { question, activity } of asked) for (const { at, title } of notesOf(activity).length ? tagsUsed(store, activity) ?? [] : []) {
    const words = at && question.slice(...at);
    if (words?.startsWith('@')) names.add(words.slice(1));
    if (title) names.add(title);
  }
  const sought = [...names].map((name) => name.normalize('NFC').trim()).filter((name) => name.length >= SHORT).sort((a, b) => b.length - a.length);
  const anywhere = sought.length ? new RegExp(`@?(?<![\\p{L}\\p{N}\\p{M}])(?:${sought.map((name) => name.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&').replace(/\s+/g, '\\s+')).join('|')})(?![\\p{L}\\p{N}\\p{M}])`, 'giu') : undefined;
  return asked.map(({ question, activity }) => {
    const places = notesOf(activity).flatMap(({ at }) => Array.isArray(at) && question.slice(...at).startsWith('@') ? [at] : []).sort((a, b) => b[0] - a[0]);
    const bare = places.reduce((text, [start, end]) => text.slice(0, start) + GONE + text.slice(end), question);
    return anywhere ? bare.normalize('NFC').replace(anywhere, GONE) : bare;
  });
}

/**
 * One stored question by itself, without the names of what was tagged for it. An answer to a card is only what the person
 * wrote there: the rest is words of an answer. So are quoted lines, which go last, as the places of the tags count them.
 */
export function ownWords(store: Store, question: string, stored: string | null) {
  let activity: ChatActivity | undefined;
  let own = question;
  try { activity = JSON.parse(stored ?? 'null') ?? undefined; own = writtenIn({ question, activity }); } catch { /* A damaged note has no tags. */ }
  return redactStoredText(withoutTagged(store, [{ question: own, activity }])[0]!.replace(/^[^\S\n]*>[^\n]*(?:\n|$)/gm, '').trim());
}
