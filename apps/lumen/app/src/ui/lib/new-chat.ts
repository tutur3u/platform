import type { ChatScope } from '../../chat/types';

/** Whether this page stands in Lumen's own window. */
const inApp = () => typeof window !== 'undefined' && 'lumenWindow' in window;
/** The keys for a new chat. In a browser the first of them already open a new window. */
export const newChatKeys = () => inApp() ? { hotkey: 'Mod+N', keys: 'Mod N', aria: 'Meta+N Control+N' } as const
  : { hotkey: 'Mod+Shift+O', keys: 'Mod ⇧ O', aria: 'Meta+Shift+O Control+Shift+O' } as const;

/** `/new`, alone or with the first question of the new chat. Nothing for any other text. */
export function newCommand(text: string): string | undefined {
  const found = /^\s*\/new(?:\s([\s\S]*))?$/i.exec(text);
  return found ? (found[1] ?? '').trim() : undefined;
}

/** What a question sent with `/new` was written under: only a chat on the same terms may send it by itself. */
export interface NewChatTerms { words: string; provider: string; model: string; scope: ChatScope }
const starting = new Map<string, NewChatTerms>();
export const startChatWith = (id: string, terms: NewChatTerms) => { starting.set(id, terms); };
export const startingWith = (id: string) => starting.get(id);
export const started = (id: string) => { starting.delete(id); };
/** The new chat reads everything, so a limited one before it was something else. */
export const sameTerms = (before: NewChatTerms, now: { provider?: string; model: string }) =>
  before.scope.kind === 'all' && before.provider === now.provider && before.model === now.model;
