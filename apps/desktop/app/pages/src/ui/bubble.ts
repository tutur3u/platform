import { useSyncExternalStore } from 'react';
import type { ChatTag } from '../chat-tags/types';
import { type BoxTag, forgetCopied, joinTags, withoutNames } from './lib/box-tags';
import { type ChatFile, withoutRecords } from './chat-files';

/** Where the large chat grew from, and so where it goes back to: the question box of Home, or the small window. */
export type LargeFrom = 'box' | 'window';
/** The chat bubble is one per window, so any page can open it with a question already written. Large, it is the same chat with more room. */
interface BubbleState { open: boolean; draft: string; files: ChatFile[]; large?: LargeFrom;
  /** What was chosen for the question that is being written. */
  tags: BoxTag[];
  /** Words that were meant for the chat came back into the box, from a question or a card. They stay a message, and are never sorted as a note. It ends with an empty box. */
  forChat?: boolean;
  /** It was opened to add something, perhaps to one dataset. */
  adding?: { dataset?: string };
  /** How often it was opened, also while it was open already. Each time the box gets the keyboard. */
  asked: number }
let state: BubbleState = { open: false, draft: '', files: [], tags: [], asked: 0 };
const listeners = new Set<() => void>();

function update(next: Partial<BubbleState>) {
  state = { ...state, ...next };
  if (state.forChat && !state.draft.trim()) state = { ...state, forChat: undefined };
  for (const listener of listeners) listener();
}

/** In the corner of the page, or large where the page has a question box to grow from. */
export function openBubble(draft?: string) {
  if (!home && !isLarge()) return openSmall(draft);
  if (draft?.trim()) addToDraft(draft);
  update({ open: true, large: state.large ?? 'box', asked: state.asked + 1 });
}
/** Large at once, for adding something. Closing it leads back to the page. */
export const openAdding = (dataset?: string) => update({ open: true, large: 'box', adding: { dataset }, asked: state.asked + 1 });
/**
 * Large, with the keyboard in the box, and one item beside the words. Words that wait there keep what they were about.
 */
export const openAbout = (tag: ChatTag) => update({ open: true, large: 'box', adding: undefined, asked: state.asked + 1,
  tags: joinTags(state.draft.trim() ? state.tags : [], [tag]) });
/** The dataset this chat is to add to. */
export const addingTo = () => state.adding?.dataset;
export const isAdding = () => Boolean(state.adding);
export const endAdding = () => update({ adding: undefined });
export const openSmall = (draft?: string) => update({ open: true, large: undefined, asked: state.asked + 1, ...(draft === undefined ? {} : { draft, forChat: undefined }) });
export const closeBubble = () => update({ open: false, large: undefined });
/** The small window becomes the large chat, and back. The conversation and the words in the box stay as they are. */
export const setLarge = (large?: LargeFrom) => update({ large });
export const isLarge = () => state.open && Boolean(state.large);
export const setBubbleDraft = (draft: string) => update({ draft });
/** Behind the words that wait there, which are never replaced. `forChat`: they were meant for the chat. */
export function addToDraft(text: string, forChat?: boolean) {
  const waiting = state.draft.trim();
  update({ ...(!waiting.includes(text.trim()) && { draft: waiting ? `${waiting}\n${text}` : text }), ...(forChat && { forChat }) });
}
/** Files that wait for a question. Like its words they live only in this window. */
export const setBubbleFiles = (files: ChatFile[]) => update({ files });
export const bubbleFiles = () => state.files;
/** Those that came back or were added. When they are too many for one question none is dropped: the person removes some before Send. */
export const addBubbleFiles = (files: readonly ChatFile[]) => update({ files: [...state.files, ...files.filter((file) => !state.files.includes(file))] });
export const bubbleTags = () => state.tags;
export const setBubbleTags = (tags: BoxTag[]) => update({ tags });
export const addBubbleTags = (tags: readonly BoxTag[]) => update({ tags: joinTags(state.tags, tags) });
/** Files and tagged records that were deleted for good. */
export const forgetBubbleFiles = (records: readonly string[]) => {
  forgetCopied();
  update({ files: withoutRecords(state.files, records) ?? [], tags: withoutNames(state.tags, records, state.draft) });
};
/** A question written but not sent lives only in this window, also while the bubble is closed. */
export const bubbleDraft = () => state.draft.trim();
export const bubbleForChat = () => Boolean(state.forChat);
export const bubbleOpen = () => state.open;
export const useBubble = () => useSyncExternalStore((notify) => {
  listeners.add(notify);
  return () => { listeners.delete(notify); };
}, () => state);

/** The question box of a page, while it is in view. It opens the same window as the round button. */
let box: HTMLElement | undefined;
/** The same box, also while it is scrolled out of view. */
let home: HTMLElement | undefined;
export const questionBox = () => home;
const boxListeners = new Set<() => void>();
const showBox = (next?: HTMLElement) => {
  if (next === box) return;
  box = next;
  for (const listener of [...boxListeners]) listener();
};
/** Follows a page's question box until the page closes. */
export function watchQuestionBox(element: HTMLElement) {
  home = element;
  // The first look comes before the page is painted, so the round button is not shown for a moment first.
  const { top, bottom } = element.getBoundingClientRect();
  showBox(bottom > 0 && top < window.innerHeight ? element : undefined);
  const observer = new IntersectionObserver((entries) => showBox(entries.at(-1)?.isIntersecting ? element : undefined));
  observer.observe(element);
  return () => { observer.disconnect(); if (home === element) home = undefined; showBox(); };
}
export const useQuestionBox = () => useSyncExternalStore((notify) => {
  boxListeners.add(notify);
  return () => { boxListeners.delete(notify); };
}, () => box);
