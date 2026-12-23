import type { JSONValue } from 'ai';

export type Options = Record<string, Record<string, JSONValue>>;

/** What a model may write when a caller names no limit. */
const REPLY = 4_000;
/** Thinking counts as output, so a model that thinks needs room for it beside the reply. Only what it uses is paid for. */
const THINKING_ROOM = 16_000;
const THINKS = /^(?:gpt-(?:[5-9]|\d\d)|o[1-9]|gemini-(?!1\.|2\.0)|claude-[a-z]+-[4-9])/;

/** Whether this model thinks before it writes, as far as its name tells. */
export function thinks(model: string) {
  const name = model.split('/').at(-1)!;
  return THINKS.test(name) && !name.includes('-chat');
}

/** `more` is for a second try, after a reply that ran out of room. */
export const replyTokens = (model: string, wanted = REPLY, more = false) =>
  thinks(model) ? wanted + THINKING_ROOM * (more ? 2 : 1) : wanted;

/** Asks for little thinking, for work such as sorting records where long thought only costs money. */
export function lowEffort(provider: string, model: string): Options | undefined {
  if (!thinks(model)) return undefined;
  if (provider === 'openai') return { openai: { reasoningEffort: 'low' } };
  if (provider === 'google') return { google: { thinkingConfig: model.startsWith('gemini-2.5') ? { thinkingBudget: 2_048 } : { thinkingLevel: 'low' } } };
  return undefined;
}
