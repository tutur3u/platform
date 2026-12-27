import type { AskCard, AskPick } from '../../chat-asks/types';
import type { ChatTurn } from '../../chat/types';

/** What is chosen on a card before it is sent. Without a choice and without words, Lumen decides. */
export interface AskDraft extends Pick<AskPick, 'value' | 'until'> { picked: number[]; other: boolean; text: string }
interface Kept { thread: string; draft: AskDraft[]; /** What was sent before, when an answer is changed. */ sent?: readonly AskPick[] }

const NOTHING: AskDraft = { picked: [], other: false, text: '' };
/** Outlives the page, so looking at another chat loses no choice. Memory only: never stored. It holds places in a list and the person's own words, never the card's. */
const drafts = new Map<string, Kept>();

/** A card as it can be answered now. With another message after it, it is another question. */
export const askKey = (turn: Pick<ChatTurn, 'id' | 'createdAt'>, next?: Pick<ChatTurn, 'id'>) => `${turn.id} ${turn.createdAt} ${next?.id ?? ''}`;
export const startOf = ({ questions }: Pick<AskCard, 'questions'>, answers?: readonly AskPick[]): AskDraft[] => questions.map(({ kind }, at) => {
  const { picked = [], text = '', value, until } = answers?.[at] ?? {};
  return { picked, text, other: kind === 'text' || Boolean(text), ...(value !== undefined && { value }), ...(until !== undefined && { until }) };
});
export const draftOf = (key: string, card: AskCard, answers?: readonly AskPick[]) => drafts.get(key)?.draft ?? startOf(card, answers);
export const keepAsk = (key: string, thread: string, draft: AskDraft[], sent?: readonly AskPick[]) => { drafts.set(key, { thread, draft, sent }); };
export const dropAsk = (key: string) => { drafts.delete(key); };
/** The chat was deleted. */
export const dropAsks = (thread: string) => { for (const [key, kept] of drafts) if (kept.thread === thread) drafts.delete(key); };

export const picksOf = (draft: readonly AskDraft[]): AskPick[] => draft.map(({ picked, other, text, value, until }) => ({
  ...(picked.length && { picked: [...picked].sort((a, b) => a - b) }), ...(other && text.trim() && { text: text.trim() }),
  // Words of the person's own take the place of an amount or a day.
  ...(!other && value !== undefined && { value, ...(until !== undefined && { until }) }),
}));

/** The chat took the answer, which now has the words. */
export function sentAsk(thread: string, answers: readonly AskPick[]) {
  const sent = JSON.stringify(answers);
  for (const [key, kept] of drafts) if (kept.thread === thread && JSON.stringify(picksOf(kept.draft)) === sent) drafts.delete(key);
}

/** What the person wrote on a card and has not sent. */
const wordsOf = ({ draft, sent }: Kept) => draft.flatMap(({ text }, at) => text.trim() && text.trim() !== sent?.[at]?.text ? [text.trim()] : []);
/** An amount or a day that was entered and not sent. Without its question it says nothing, so it never goes into the message box. */
const entered = ({ draft, sent }: Kept) => draft.some(({ value, until }, at) => (value !== undefined && value !== sent?.[at]?.value) || (until !== undefined && until !== sent?.[at]?.until));
/** The chat with something of either, for an update that would close the window. */
export const askedChat = () => [...drafts.values()].find((kept) => wordsOf(kept).length || entered(kept))?.thread;
/** All such words of a chat, for a page that shows them because the chat was deleted. */
export const askedWords = (thread: string) => [...drafts.values()].filter((kept) => kept.thread === thread).flatMap(wordsOf).join('\n');

/** Words on cards of this chat that nobody can answer any more: something was written meanwhile, or the card is gone. They are handed over once. */
export function strayWords(thread: string, turns: readonly ChatTurn[]) {
  const open = new Set(turns.flatMap((turn, at) => turn.activity?.ask ? [askKey(turn, turns[at + 1])] : []));
  const left: string[] = [];
  for (const [key, kept] of drafts) {
    if (kept.thread !== thread || open.has(key)) continue;
    left.push(...wordsOf(kept));
    drafts.delete(key);
  }
  return left.join('\n');
}

/** Another choice in one question. One option takes the place of the last; several stand together. */
export function choose(draft: AskDraft = NOTHING, several: boolean, choice: number | 'other' | 'decide', on = true): AskDraft {
  if (choice === 'decide') return on ? { ...draft, picked: [], other: false } : draft;
  if (choice === 'other') return { ...draft, picked: several ? draft.picked : [], other: on };
  if (!several) return { ...draft, picked: [choice], other: false };
  const rest = draft.picked.filter((place) => place !== choice);
  return { ...draft, picked: on ? [...rest, choice] : rest };
}
