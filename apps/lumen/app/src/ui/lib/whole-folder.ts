import { useSyncExternalStore } from 'react';

/** `id` tells one question from the next, so that each gets a box of its own. */
interface Asked { id: number; names: string[]; answer: (yes: boolean) => void; /** Where the keyboard goes afterwards. */ back?: HTMLElement | null }

// Outside of any page, since what the folder was chosen, typed or dropped in may be gone by then.
let asked: Asked | null = null;
let id = 0;
const listeners = new Set<() => void>();
const show = (next: Asked | null) => { asked = next; for (const listener of listeners) listener(); };

/** Asks once before folders that hold nearly everything of a person are added, all of them together. Nothing is read until the answer is yes. */
export function askWholeFolders(names: string[], back?: HTMLElement | null): Promise<boolean> {
  answerWholeFolders(false);
  return new Promise((resolve) => show({ id: ++id, names, answer: resolve, back }));
}
/** Only the first answer counts. */
export function answerWholeFolders(yes: boolean) {
  const question = asked;
  if (!question) return;
  show(null);
  question.answer(yes);
}
/** Once a question is gone. Another one that came meanwhile keeps the keyboard. */
export const leaveWholeFolders = (question: Asked | null) => { if (!asked && question?.back?.isConnected) question.back.focus(); };
export const useWholeFolders = () => useSyncExternalStore((listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; }, () => asked, () => null);
