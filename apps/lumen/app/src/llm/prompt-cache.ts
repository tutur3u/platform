import type { JSONValue, ModelMessage, SystemModelMessage } from 'ai';
import type { TextInput } from '../generate/types';

type ProviderOptions = NonNullable<ModelMessage['providerOptions']>;

export interface CachedRequest extends Keeping {
  system: string | SystemModelMessage;
  messages: ModelMessage[];
}

/** How one request says what may be kept: `options` through the library, `fields` for what the library has no word for. */
export interface Keeping { options?: ProviderOptions; fields?: Record<string, JSONValue> }

/** Five minutes, the shortest there is. The one-hour kind is never asked for. */
const ANTHROPIC_MARK: ProviderOptions = { anthropic: { cacheControl: { type: 'ephemeral' } } };
/** Without a time of its own, so the 30 minutes that are the shortest there are. */
const OPENAI_MARK: ProviderOptions = { openai: { promptCacheBreakpoint: { mode: 'explicit' } } };

/** From GPT-5.6 on, only a start that ends at a mark is found again. */
const OPENAI_MARKS = /^gpt-(?:5\.(?:[6-9]|\d\d)|[6-9]|\d\d)(?:[.-]|$)/;
/** Older models that would otherwise keep a start for up to a day. GPT-5.5 is not here: it refuses the short time. */
const KEEPS_A_DAY = /^gpt-(?:5(?:\.[124])?(?:-codex(?:-max|-mini)?|-chat-latest)?|4\.1)(?:-\d{4}-\d\d-\d\d)?$/;

/** Google charges for what these keep from 12 January 2027 on. Before that day the wish to keep nothing has no effect. */
const GEMINI_4 = /^gemini-(?:[4-9]|\d\d|helium)(?:[.-]|$)/;

/**
 * A request that nobody continues, such as one for records or a suggestion. Keeping its start would cost a quarter more
 * and never be read, so nothing is kept where a provider lets a request say so, and only for the short time elsewhere.
 */
export function keptOnce(provider: string, model: string): Keeping {
  if (provider === 'google' && GEMINI_4.test(model)) return { fields: { cacheControl: { mode: 'OFF' } } };
  if (provider !== 'openai') return {};
  // Its own marks only, and there are none.
  if (OPENAI_MARKS.test(model)) return { options: { openai: { promptCacheOptions: { mode: 'explicit' } } } };
  return KEEPS_A_DAY.test(model) ? { options: { openai: { promptCacheRetention: 'in_memory' } } } : {};
}

/** Letters as people see them, so an emoji or a letter with its tone mark is one. */
const LETTERS = new Intl.Segmenter();

/**
 * The part of a message that comes back and the part that may not. A letter is never cut: it goes to the second part.
 * A provider refuses a blank part, so then the message stays whole.
 */
function parts({ role, content }: TextInput['messages'][number], head: number | undefined): [string, string] | undefined {
  if (role !== 'user' || !head) return undefined;
  const end = LETTERS.segment(content).containing(head)?.index ?? head;
  const both: [string, string] = [content.slice(0, end), content.slice(end)];
  return both.every((part) => part.trim()) ? both : undefined;
}

/** Marks the fixed text, where the last question ended, which is read, and where this one ends, which is kept for the next. */
function marked({ system, messages, heads }: Pick<TextInput, 'system' | 'messages' | 'heads'>, mark: ProviderOptions): CachedRequest {
  const split = messages.map((message, index) => parts(message, heads?.[index]));
  const newest = split.flatMap((both, index) => both ? [index] : []).slice(-2);
  return {
    system: { role: 'system', content: system, providerOptions: mark },
    messages: messages.map((message, index): ModelMessage => {
      const both = split[index];
      if (!both) return message;
      const [head, rest] = both;
      return { role: 'user', content: [{ type: 'text', text: head, ...(newest.includes(index) ? { providerOptions: mark } : {}) }, { type: 'text', text: rest }] };
    }),
  };
}

/**
 * Lets a provider read the unchanged start of a chat again at a lower price. Only a chat says `stable`; the text of a
 * single request is sent as it is. Google and Tuturuuu AI Studio need nothing for it. Nothing about the person,
 * the chat or its records is in what is added here, and nothing is created at the provider that would have to be deleted.
 */
export function cachedRequest(provider: string, model: string, input: Pick<TextInput, 'system' | 'messages' | 'stable' | 'heads'>): CachedRequest {
  const plain = { system: input.system, messages: input.messages };
  if (input.stable === undefined) return { ...plain, ...keptOnce(provider, model) };
  if (provider === 'anthropic') return marked(input, ANTHROPIC_MARK);
  if (provider !== 'openai') return plain;
  // Only up to the marks: keeping what changes with every question would cost more and never be read.
  if (OPENAI_MARKS.test(model)) return { ...marked(input, OPENAI_MARK), options: { openai: { promptCacheOptions: { mode: 'explicit' } } } };
  // The same name for every chat. It only leads requests with the same start to the same computer.
  return { ...plain, options: { openai: { promptCacheKey: 'lumen-chat', ...(KEEPS_A_DAY.test(model) ? { promptCacheRetention: 'in_memory' } : {}) } } };
}
