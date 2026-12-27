import type { LiveTool } from '../voice/gemini-live';
import type { LookupKind } from '../voice/types';

/** How much one talk may look up, whatever a record or Gemini says. */
export const LOOKUPS = {
  /** For one thing the person says. */
  question: 4,
  talk: 24,
  /** Characters of results in one talk. */
  chars: 120_000,
  /** How long a lookup waits for the words of the question. */
  heardMs: 1_200,
  /** One lookup. */
  ms: 20_000,
} as const;

const none = { type: 'object', properties: {} };
const text = (description: string) => ({ type: 'string', description });

/** What Gemini may ask for. Every one of them only reads. */
const TOOLS: Record<LookupKind, LiveTool> = {
  search: {
    name: 'search_records',
    description: 'Searches the person\'s own records in Lumen. Call it before you say anything about their people, projects, notes, contracts, plans, tasks or numbers, and again when the subject changes. '
      + 'Do not call it for general knowledge, small talk, or when the answer is already in an earlier result.',
    parameters: { type: 'object', properties: { query: text('What to look for, in the person\'s own words and language, with every name they said.') }, required: ['query'] },
  },
  open: {
    name: 'open_record',
    description: 'Reads one record in full, with the records linked to it. Call it when an earlier result names the right record but not the detail that was asked for, or when the person asks what belongs to it.',
    parameters: { type: 'object', properties: { ref: text('The number of the lookup, a hyphen and the number of the record in it, such as 2-5 for record [5] of lookup 2.') }, required: ['ref'] },
  },
  due: {
    name: 'whats_due',
    description: 'Lists what is late, due today and coming up, by the dates in the person\'s records. Call it when they ask what is next, what is due, what their day or week looks like, or what matters now.',
    parameters: none,
  },
  datasets: {
    name: 'list_datasets',
    description: 'Lists the datasets this chat may use and how many records each has. Call it only when the person asks what they have in Lumen or how many records there are.',
    parameters: none,
  },
  page: {
    name: 'this_page',
    description: 'Reads what the person has open in Lumen right now. Call it when they say "this", "here" or "this page" and nothing earlier in the talk says what they mean.',
    parameters: none,
  },
  skill: {
    name: 'use_skill',
    description: 'Gets the steps of one skill from the list of skills. Call it when what the person asks for fits one of them, before you answer.',
    parameters: { type: 'object', properties: { name: text('The name of the skill as the list gives it.') }, required: ['name'] },
  },
};

export const toolsFor = (kinds: readonly LookupKind[]) => kinds.map((kind) => TOOLS[kind]);
export const toolKind = (name: string) => (Object.keys(TOOLS) as LookupKind[]).find((kind) => TOOLS[kind].name === name);
