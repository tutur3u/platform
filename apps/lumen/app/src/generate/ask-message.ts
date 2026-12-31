import type { Store } from '../db/store';
import type { OrganizationLens } from '../profile/lens';
import type { agendaFor } from './ask-agenda';
import { askRecords, type AskSource } from './ask-context';
import { ageLine } from './ask-now';
import { fixedRules, type QuestionRules, questionRules, wholeRules } from './ask-rules';
import { countLine, lastLines } from './ask-totals';
import type { Conversation } from './conversation';
import { type ChatKind, chatMessages, chatRules } from './plain-chat';
import type { Locale, TextInput } from './types';

/** Records of the last answer that are named, at most. */
const NAMED = 10;
/** Among the rules at the start, a small model did not follow it: it answered from what it knows and cited records for it. */
const APART_LINE = 'If the question has nothing to do with what is in the records, such as general knowledge, writing or translation, just answer it from what you know, without records and without citations.';
/** Of the person's own words, enough to tell their language. */
const BEGAN = 200;

export interface QuestionParts {
  question: string;
  locale: Locale;
  now: number;
  today: string;
  agenda: ReturnType<typeof agendaFor>;
  /** What this question may read, as it is now. */
  readable: { read: (id: string) => unknown };
  lens: OrganizationLens;
  /** What the count line counts: the datasets asked about, and how many records the person chose. */
  collections: readonly { name: string; count: number }[];
  chosen?: number;
  /** Records a person tagged from outside of what is counted. */
  apart?: ReadonlySet<string>;
  rules: Omit<QuestionRules, 'marked' | 'outdated' | 'evidence' | 'languages'>;
  /** Records that were changed since they were sent. */
  renewed: readonly string[];
  /** What the person had in front of them, with the numbers of its records. */
  page?: (numberOf: (id: string) => number | undefined) => string;
  /** Records that may be the same as those the question is about. */
  duplicates?: (numberOf: (id: string) => number | undefined) => string;
  /** What the question asks for that is empty in its records: above the question, or after it. */
  empty: (numberOf: (id: string) => number | undefined) => { above: string; after: string };
  /** For a model that gets every question with its own records: all rules at the start, and whether some records come in parts. */
  plain?: { excerpts: boolean };
  /** For the answer to a card: the person's own words whose language counts, or empty when they do not go along. */
  began?: string;
  /** A message that needs no records: it goes as it was written, with a few rules. */
  chat?: ChatKind;
  /** For a model that may look things up itself: what it is told about that. */
  lookups?: string;
}

/**
 * The whole request as it is sent. The last message begins with the records of the question, which stay as they are for
 * the rest of the conversation. Everything after them is for this question only.
 */
export function askMessages(store: Store, sent: ReturnType<Conversation['write']>, parts: QuestionParts, background: string): {
  system: string; messages: TextInput['messages']; heads: number[]; sources: (AskSource | undefined)[]; evidence: string; when: string;
  /** The number of a record that is there with its text. */
  numberOf: (id: string) => number | undefined;
  /** How many records have facts that are not there. */
  missing: number;
  /** The records of this question by themselves, what Lumen says about them, and the number of every record. */
  records: string; notes: string; numbers: ReadonlyMap<string, number>;
} {
  const { question, locale, now, today, agenda, lens, collections, chosen, apart, renewed } = parts;
  const numberOf = (id: string) => sent.numbers.get(id);
  const shown = (id: string) => sent.present.has(id) ? numberOf(id) : undefined;
  const sources = sent.sources.filter((source) => source !== undefined);
  const counted = countLine(collections, chosen, sources.filter(({ id }) => !apart?.has(id))) + (apart?.size ? ' What the user tagged from elsewhere is not counted there.' : '');
  const texts = [...sent.messages.filter(({ role }) => role === 'user').map(({ content }) => content), sent.opening + sent.records];
  const outdated = renewed.flatMap((id) => { const number = numberOf(id); return number && !sent.present.has(id) ? [number] : []; });
  // A record keeps its number when it is deleted, so the list asks again whether it may be read.
  const near = agenda.lines((id) => parts.readable.read(id) ? numberOf(id) : undefined, (id) => sent.present.has(id)).map((line) => `${line}\n`).join('');
  // The lens knows about the marks in the list of dates.
  const given: QuestionRules = { ...parts.rules, marked: sent.marked || lens.marked(), outdated, evidence: texts.join('\n'), languages: sent.languages };
  const page = parts.page?.(shown) ?? '';
  const duplicates = parts.duplicates?.(shown) ?? '';
  const empty = parts.empty(shown);
  // A small model answers "How much is it worth?" for every record it sees, unless it is told where to look. What is open on
  // the page says that already. Naming all records that fit made it worse.
  const used = page ? [] : sent.answered.map((number) => `[${number}]`);
  const about = used.length ? `\nThe answer above used ${used.slice(0, NAMED).join(', ')}${used.length > NAMED ? ' and others' : ''}. If the question does not say what it is about, it is about what that answer was about, not about all records.` : '';
  const when = agenda.current ? today : today + ageLine(store, askRecords(store, sources.map(({ id }) => id)), now, sent.languages.at(-1) ?? locale);
  const evidence = [...texts, near].join('\n');
  const rest = { sources: sent.sources, evidence, when, numberOf: shown, missing: sent.missing, records: sent.records, notes: sent.notes, numbers: sent.numbers };
  if (parts.chat) return { system: chatRules(parts.chat, locale, today, parts.lookups), messages: chatMessages(sent.messages, question, background), heads: [...sent.heads, 0], ...rest };
  if (parts.plain) {
    const content = `${background}${sent.records || 'Records:\n'}${near}
${page}${when}
${counted}${sent.notes}${duplicates}${empty.above}

Question: ${question}${empty.after}

${lastLines(locale)}
${APART_LINE}${lens.last()}`;
    return { system: wholeRules(locale, given, parts.plain.excerpts), messages: [...sent.messages, { role: 'user', content }], heads: [...sent.heads, 0], ...rest };
  }
  const head = sent.records ? sent.opening + sent.records : '';
  const content = `${head || sent.opening}${head ? '' : sources.length ? 'No new records for this question.\n' : 'Records:\n'}${near}${questionRules(given)}${background && `\n${background}`}
${page}${when}
${counted}${sent.notes}${duplicates}${empty.above}${about}

Question: ${question}${empty.after}

${lastLines(locale, Boolean(parts.lookups), parts.began?.replace(/^>.*$/gm, '').trim().slice(0, BEGAN))}${lens.last()}`;
  return { system: fixedRules(locale, parts.lookups, locale === 'vi' || sent.languages.includes('vi')), messages: [...sent.messages, { role: 'user', content }], heads: [...sent.heads, head.length], ...rest };
}
