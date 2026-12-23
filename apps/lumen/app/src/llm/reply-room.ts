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

/** Claude models that let a request say how much they think. The others refuse it. */
const CLAUDE_EFFORT = /^claude-(?:opus-4-[5-9]|sonnet-4-[6-9]|[a-z]+-(?:[5-9]|[1-9]\d))(?:-|$)/;
/** These think little or not at all by themselves, so asking for a little would make them slower. */
const QUICK = /^(?:gemini-.*flash-lite|gpt-5\.[124](?!\d|.*codex))/;
/** They know no low effort and refuse the request. */
const NEVER_LOW = /^gpt-.*-pro(?:-|$)/;

/**
 * Little thinking for an answer in Standard, only where the model would think more by itself and takes the wish. Who wants
 * more thought chooses Thinking or Research, where the provider's own measure holds.
 */
export function quickAnswer(provider: string, model: string): Options | undefined {
  if (provider === 'anthropic') return CLAUDE_EFFORT.test(model) ? { anthropic: { effort: 'low' } } : undefined;
  const little = QUICK.test(model) || NEVER_LOW.test(model) ? undefined : lowEffort(provider, model);
  // The library asks for a summary along with any effort. Standard shows none, so OpenAI need not write one.
  return little?.openai ? { openai: { ...little.openai, reasoningSummary: null } } : little;
}

/** Asks for little thinking, for work such as sorting records where long thought only costs money. */
export function lowEffort(provider: string, model: string): Options | undefined {
  if (!thinks(model)) return undefined;
  if (provider === 'openai') return { openai: { reasoningEffort: 'low' } };
  if (provider === 'google') return { google: { thinkingConfig: model.startsWith('gemini-2.5') ? { thinkingBudget: 2_048 } : { thinkingLevel: 'low' } } };
  return undefined;
}
