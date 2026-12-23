import type { Collection } from '../db/store';
import type { LinkedRecord } from '../db/links';
import { lower, tidy } from './words';

/** Words before a name that are no part of it. Not "an" and "a": An Mai is somebody else than Mai, and "a fair" is none that is known. */
const BEFORE = /^(?:the|my|our|mr|mrs|ms|dr|prof|anh|chị|cô|chú|bác|ông|bà|bạn|thầy|bé)\.?\s+(?=\S)/iu;
/** As it goes into a record. "An" stays, because it is a name as well: An Nguyen, An Phat. So does the A of "A Phủ". */
export const withoutArticle = (name: string) => tidy(name).replace(/^(?:[Tt]he|THE|a|A(?!\s+\p{Lu}))\s+(?=\S)/u, '');
const plain = (text: string) => lower(text).normalize('NFD').replace(/\p{M}/gu, '').replaceAll('đ', 'd');
const wordsOf = (text: string) => lower(text).split(/[^\p{L}\p{N}]+/u).filter(Boolean);

export interface Found {
  ids: string[];
  /** The name was written as it stands in the record, or is the first or last name of one person. */
  sure: boolean;
}

/** Whether the records of a dataset are people, so that a first name can stand for one. */
export const isPeople = (collection: Collection) => collection.kind === 'contacts'
  || collection.fields.some((field) => ['organisation', 'birthday'].includes(field.key))
  || /^(?:name|full name|họ tên|tên)$/i.test(collection.fields[0]?.label ?? '') && collection.fields.some((field) => /^(?:e-?mail|phone|điện thoại)$/i.test(field.label));

/** Finds the records a name can mean. More than one is a question for the person, never a guess. */
export class Names {
  private readonly titles: { record: LinkedRecord; title: string; words: string[]; people: boolean }[];
  constructor(records: readonly LinkedRecord[], collections: ReadonlyMap<string, Collection>) {
    this.titles = records.flatMap((record) => {
      const collection = collections.get(record.collectionId);
      const title = lower(record.title);
      return collection && title ? [{ record, title, words: wordsOf(title), people: isPeople(collection) }] : [];
    });
  }

  find(name: string, fits: (record: LinkedRecord) => boolean = () => true): Found {
    const written = lower(name);
    const forms = [...new Set([written, written.replace(BEFORE, '')])].filter(Boolean);
    const pool = this.titles.filter(({ record }) => fits(record));
    const named = (test: (item: (typeof pool)[number], form: string) => boolean) =>
      [...new Set(forms.flatMap((form) => pool.filter((item) => test(item, form)).map(({ record }) => record.id)))];
    const bare = (title: string) => title.replace(BEFORE, '');
    // "Mai" can be the record "Mai" as well as Mai Tran and Le Mai. A whole name is one person's own.
    const sure = named((item, form) => item.title === form || bare(item.title) === form
      || (item.people && wordsOf(form).length === 1 && (item.words[0] === form || item.words.at(-1) === form)));
    if (sure.length) return { ids: sure, sure: true };
    // Some of the words of a longer name, or without its accents.
    const near = named((item, form) => {
      const words = wordsOf(form);
      return plain(item.title) === plain(form) || (item.people && words.length > 0 && words.every((word) => item.words.includes(word)))
        || (item.people && words.length === 1 && [item.words[0], item.words.at(-1)].some((word) => word !== undefined && plain(word) === plain(form)));
    });
    return { ids: near, sure: false };
  }

  /** Whether a person in the records has this word in their name. */
  hasWord(word: string) {
    const wanted = lower(word);
    return this.titles.some((item) => item.people && item.words.includes(wanted));
  }

  /** Records whose title, or for people whose first or last name, stands in a text. */
  within(text: string): LinkedRecord[] {
    const all = lower(text);
    const words = new Set(wordsOf(text));
    const bounded = (title: string) => {
      for (let at = all.indexOf(title); at >= 0; at = all.indexOf(title, at + 1)) {
        if (!/[\p{L}\p{N}]/u.test(all[at - 1] ?? '') && !/[\p{L}\p{N}]/u.test(all[at + title.length] ?? '')) return true;
      }
      return false;
    };
    return this.titles.filter((item) => (item.title.length > 1 && bounded(item.title))
      || (item.people && [item.words[0], item.words.at(-1)].some((word) => word && word.length > 1 && words.has(word)))).map(({ record }) => record);
  }
}

/** How a name is written in a new record: without an article, and with a capital when it had none. */
export const asTitle = (name: string) => {
  const title = withoutArticle(name);
  return title.charAt(0).toLocaleUpperCase() + title.slice(1);
};
