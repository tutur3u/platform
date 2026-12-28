import type { Given, GivenRecord } from '../chat/given';
import type { ChatObservation, ChatScope } from '../chat/types';
import type { RelationshipOrigin } from '../db/relationships';
import type { AskSource } from '../generate/ask-context';
import type { Locale } from '../generate/types';

/** What a model may look up. Every one of them only reads. */
export const LOOKUP_KINDS = ['search', 'open', 'linked', 'history'] as const;
export type LookupKind = (typeof LOOKUP_KINDS)[number];

/** A tool as a model sees it: a name, when to use it, and the JSON schema of what it takes. */
export interface LookupTool { name: string; description: string; parameters: { type: 'object'; properties: Record<string, object>; required?: string[] } }

/** What a lookup may read. It comes from the person or from Lumen, never from what a model says. */
export interface Asked {
  scope: ChatScope;
  /** All of the person's own words. Only they say which organizations are left out. Empty for work without a question. */
  heard: string;
  /** What of it the person wrote, when they chose something on a card. Only that lets the title of a record outside stay. */
  written?: string;
  locale: Locale;
  /** The chat this is for, checked again with every search. Without one, only the scope counts. */
  chat?: { id: string; observed: ChatObservation; /** Whether the person had included linked records when this answer began. */ linked: boolean };
}

/** What the model has in front of it already. */
export interface Had {
  /** The number of each record. New ones go on from there, so a number means the same record in the whole answer. */
  numbers: ReadonlyMap<string, number>;
  /** The version of each record that is there in full. A search does not send it a second time. */
  whole: ReadonlyMap<string, number>;
}

/** What a question would send, for a lookup of a model that has some of it already. */
export interface Prepared {
  records: string; notes: string; given: Given; sources: readonly (AskSource | undefined)[]; numbers: ReadonlyMap<string, number>;
  /** Records that fit and are there already. */
  known: readonly string[];
  /** Organizations whose name stood with a record that is about them. They have no number of their own there. */
  mentioned: readonly string[];
}

/** A connection between two records. One that is no field and no mention says who made it, and with `revision` whether it changed since. */
export interface LookupLink { from: string; to: string; label: string; id?: string; revision?: number; by?: RelationshipOrigin }

export interface Found {
  /** For the model, with a number in front of each record. Keys are hidden. */
  text: string;
  /** Records that are there with what they say, as they are kept with the answer. */
  given: GivenRecord[];
  /** Records of which only the name is there. */
  named: string[];
  /** Records that fit too and that the model has already. */
  known: string[];
  numbers: ReadonlyMap<string, number>;
  /** By number, from 1 on. It can have gaps. */
  sources: readonly (AskSource | undefined)[];
  links: LookupLink[];
  /** Organizations that are only named with one of the records. */
  mentioned: readonly string[];
}

/** One record of a lookup, for code that goes on with it. Its fields are in the stored version with this number. */
export interface LookupRecord { id: string; version: number; number: number; linked: boolean }

export interface LookupLimits {
  /** For one message of the person, whoever asks: the answer and what follows from it. */
  lookups: number;
  /** Requests in which a model may ask for lookups. One more follows, in which it has to answer. */
  rounds: number;
  /** Characters of all results. */
  chars: number;
  /** One lookup. */
  ms: number;
}
export const CHAT_LOOKUPS: LookupLimits = { lookups: 6, rounds: 3, chars: 40_000, ms: 20_000 };
/**
 * How often a file that goes as it is leaves at most for one answer, as each request holds it: with the rounds, with the
 * answer, and with Google once more after a reply without a word. The line above Send says this number.
 */
export const fileSends = (provider: string) => CHAT_LOOKUPS.rounds + (provider === 'google' ? 2 : 1);
/** The most of one result. It is sent again with every request after it, so it is kept small. */
export const RESULT = { chars: 12_000, tokens: 9_000, lines: 60 } as const;
