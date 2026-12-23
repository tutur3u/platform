import { useSyncExternalStore } from 'react';

/** The chat bubble is one per window, so any page can open it with a question already written. */
interface BubbleState { open: boolean; draft: string }
let state: BubbleState = { open: false, draft: '' };
const listeners = new Set<() => void>();

function update(next: Partial<BubbleState>) {
  state = { ...state, ...next };
  for (const listener of listeners) listener();
}

export const openBubble = (draft?: string) => update({ open: true, ...(draft === undefined ? {} : { draft }) });
export const closeBubble = () => update({ open: false });
export const setBubbleDraft = (draft: string) => update({ draft });
export const useBubble = () => useSyncExternalStore((notify) => {
  listeners.add(notify);
  return () => { listeners.delete(notify); };
}, () => state);

/** The question box of a page, while it is in view. It opens the same window as the round button. */
let box: HTMLElement | undefined;
const boxListeners = new Set<() => void>();
const showBox = (next?: HTMLElement) => {
  if (next === box) return;
  box = next;
  for (const listener of [...boxListeners]) listener();
};
/** Follows a page's question box until the page closes. */
export function watchQuestionBox(element: HTMLElement) {
  // The first look comes before the page is painted, so the round button is not shown for a moment first.
  const { top, bottom } = element.getBoundingClientRect();
  showBox(bottom > 0 && top < window.innerHeight ? element : undefined);
  const observer = new IntersectionObserver((entries) => showBox(entries.at(-1)?.isIntersecting ? element : undefined));
  observer.observe(element);
  return () => { observer.disconnect(); showBox(); };
}
export const useQuestionBox = () => useSyncExternalStore((notify) => {
  boxListeners.add(notify);
  return () => { boxListeners.delete(notify); };
}, () => box);
