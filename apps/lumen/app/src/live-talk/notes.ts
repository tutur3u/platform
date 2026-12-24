import type { Given, GivenRecord, Recalled } from '../chat/given';
import type { AskSource } from '../generate/ask-context';
import { overlap, termSet } from '../mind/terms';
import type { Found } from './reader';

const unique = <T>(items: readonly T[], key: (item: T) => string) => [...new Map(items.map((item) => [key(item), item])).values()];

/**
 * Several lookups of one answer as one note, so that deleting any of their records for good reaches the answer. `held` are the
 * datasets of a limited chat, for an answer without any lookup.
 */
export function mergeGiven(notes: readonly Given[], first: Pick<Given, 'at' | 'edges'>, turns: readonly { id: string }[], held?: string[]): Given {
  const records = new Map<string, GivenRecord[]>();
  for (const record of notes.flatMap((note) => note.records)) {
    const kept = records.get(record.id) ?? [];
    const latest = Math.max(record.version, ...kept.map(({ version }) => version));
    const same = [...kept, record].filter(({ version }) => version === latest);
    const whole = same.find(({ part }) => !part);
    // The later version counts, all of it before a part. Two different parts of the same version both stay.
    records.set(record.id, whole ? [whole] : unique(same, ({ part }) => JSON.stringify(part)));
  }
  // A talk brings nothing of the earlier messages along. The next typed question starts from the last few of them.
  const told = turns[0]?.id;
  // Only when every lookup was held to some datasets.
  const within = !notes.length ? held : notes.every((note) => note.within) ? [...new Set(notes.flatMap((note) => note.within!))] : undefined;
  const kept = turns.at(-5)?.id ?? told;
  return {
    at: Math.min(first.at, ...notes.map(({ at }) => at)), edges: Math.max(first.edges, ...notes.map(({ edges }) => edges)),
    ...(notes.at(-1)?.language ? { language: notes.at(-1)!.language } : {}),
    records: [...records.values()].flat(), named: [...new Set(notes.flatMap(({ named }) => named))].filter((id) => !records.has(id)),
    start: null, ...(within ? { within } : {}), ...(kept ? { kept } : {}), ...(told && told !== kept ? { told } : {}),
  };
}

export function mergeRecalled(notes: readonly (Recalled | undefined)[]): Recalled | undefined {
  const used = notes.filter((note) => note !== undefined);
  if (!used.length) return undefined;
  const list = <K extends 'records' | 'about' | 'saved'>(key: K) => [...new Set(used.flatMap((note) => note[key] ?? []))];
  const chats = unique(used.flatMap((note) => note.chats ?? []), ({ chat, turn }) => `${chat} ${turn}`);
  const [records, about, saved, memories] = [list('records'), list('about'), list('saved'), Math.max(0, ...used.map((note) => note.memories ?? 0))];
  // Fields a later version of chat adds are kept as they are, the last one winning.
  return { ...Object.assign({}, ...used) as Recalled, ...(memories ? { memories } : {}), ...(chats.length ? { chats } : {}), ...(records.length ? { records } : {}), ...(about.length ? { about } : {}), ...(saved.length ? { saved } : {}) };
}

/**
 * The records an answer speaks about: those whose name it says, or the ones opened for it. The others that went along
 * stay in the note, so the list under the answer claims no more than the answer does.
 */
export function spokenOf(answer: string, lookups: readonly { found: Pick<Found, 'records'>; opened?: string }[]): AskSource[] {
  const sources = unique(lookups.flatMap(({ found }) => [...found.records.values()]), ({ id }) => id);
  const words = sources.map(({ title }) => termSet(title));
  // A word most of them share, such as the name of a project, says nothing about which of them is meant.
  const common = (word: string) => sources.length > 2 && words.filter((terms) => terms.has(word)).length > sources.length / 2;
  const named = sources.filter((_, index) => {
    const terms = words[index]!;
    const own = new Set([...terms].filter((word) => !common(word)));
    return terms.size > 0 && overlap(terms, answer) >= Math.max(1, Math.ceil(terms.size / 2)) && (!own.size || overlap(own, answer) > 0);
  });
  const opened = new Set(lookups.flatMap((lookup) => lookup.opened ? [lookup.opened] : []));
  return unique([...named, ...sources.filter(({ id }) => opened.has(id))], ({ id }) => id).slice(0, 20);
}
