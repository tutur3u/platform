import { redactPieces } from '../secrets/redact';
import type { GenerateInput, Generator, TextInput } from './types';

/** Every text in a value. The names of its parts stay, as a reply is read by them. */
function cleaned<T>(value: T): T {
  if (typeof value === 'string') return redactPieces(value) as T;
  if (Array.isArray(value)) return value.map((item) => cleaned(item)) as T;
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([name, item]) => [name, cleaned(item)])) as T;
  return value;
}

function question(input: TextInput): TextInput {
  const messages = input.messages.map((message) => ({ ...message, content: redactPieces(message.content) }));
  const { heads, lookups } = input;
  return {
    ...input, system: redactPieces(input.system), messages,
    // How much of a message comes back unchanged is counted in what is sent.
    ...(heads && { heads: heads.map((length, at) => {
      const [before, now] = [input.messages[at]?.content ?? '', messages[at]?.content ?? ''];
      const head = before === now ? before.slice(0, length) : redactPieces(before.slice(0, length));
      return now.startsWith(head) ? head.length : 0;
    }) }),
    ...(lookups && { lookups: { ...lookups, call: async (name: string, asked: unknown) => cleaned(await lookups.call(name, asked)),
      // Only what the model gets back. An answer is for the person.
      ...(lookups.ask && { ask: (...asked: Parameters<NonNullable<typeof lookups.ask>>) => {
        const outcome = lookups.ask!(...asked);
        return typeof outcome === 'object' && 'result' in outcome ? { result: cleaned(outcome.result) } : outcome;
      } }) } }),
  };
}

const request = (input: GenerateInput): GenerateInput => ({
  ...input, instruction: cleaned(input.instruction), collectionName: cleaned(input.collectionName), ...(input.examples && { examples: cleaned(input.examples) }),
  fields: input.fields.map((field) => ({ ...field, label: cleaned(field.label), ...(field.options && { options: cleaned(field.options) }) })),
});

/**
 * The same generator, which sends no known key to a model elsewhere. A key can stand in anything that goes along: a field, a
 * title, the name of a linked record, a fact or a value from before. So the request is cleaned as a whole, right before the
 * model gets it. `elsewhere` says whether this model runs on another computer. One on this computer gets everything as it is.
 */
export function withoutKeys(generator: Generator, elsewhere: (model: string) => boolean): Generator {
  const { prepare, prepareStream, prepareText, stream } = generator;
  const asked = (input: GenerateInput) => elsewhere(input.model) ? request(input) : input;
  return {
    ...generator,
    generate: (input) => generator.generate(asked(input)),
    ...(stream && { stream: (input, output) => stream(asked(input), output) }),
    ...(prepare && { prepare: async (model) => { const go = await prepare(model); return (input) => go(asked(input)); } }),
    ...(prepareStream && { prepareStream: async (model) => { const go = await prepareStream(model); return (input, output) => go(asked(input), output); } }),
    ...(prepareText && { prepareText: async (model, use) => { const go = await prepareText(model, use); return (input) => go(elsewhere(model) ? question(input) : input); } }),
  } satisfies Generator;
}
