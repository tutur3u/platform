import type { LookupKind, LookupTool } from './types';

const number = { type: 'integer', description: 'The number of the record, such as 5 for record [5].' };
const one = { type: 'object' as const, properties: { record: number }, required: ['record'] };

/** Always the same text in the same order: a provider reads the start of a request again at a lower price only when it is unchanged. */
export const LOOKUP_TOOLS: Record<LookupKind, LookupTool> = {
  search: {
    name: 'search_records',
    description: 'Searches the person\'s records with words you choose. Use it when the records shown do not settle the question: with another name, the other language, a person or project a record mentions, or the next part of a question with several parts.',
    parameters: { type: 'object', properties: { query: { type: 'string', description: 'What to look for: names and a few plain words, in the language the records use.' } }, required: ['query'] },
  },
  open: {
    name: 'open_record',
    description: 'Reads one record in full, with the records linked to it. Use it when a record is shown only in part, or when its name fits and the detail is missing.',
    parameters: one,
  },
  linked: {
    name: 'linked_records',
    description: 'Lists every record a record is connected with, and what each connection is called. Use it for who belongs to something and what depends on it.',
    parameters: one,
  },
  history: {
    name: 'record_history',
    description: 'Lists what was changed in a record and when, with the values before and after. Use it when the question is about what something was before, or since when.',
    parameters: one,
  },
};

/** Goes with the last results, as a model otherwise does not know that it has to answer now. */
export const LAST_LOOKUP = 'That was the last lookup for this message. Answer with what you have, and say what is missing.';

export const lookupKind = (name: string) => (Object.keys(LOOKUP_TOOLS) as LookupKind[]).find((kind) => LOOKUP_TOOLS[kind].name === name);
