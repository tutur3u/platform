import type { Store } from '../db/store';
import type { Field } from '../domain/fields';
import { plainWords } from '../find/match';
import { ranges } from './ask-totals';
import { namedRecords } from './duplicates';
import type { RecordAccess } from './record-access';
import { fieldWords, isEmpty } from './in-words';
import type { Locale } from './types';

/** Fields that people ask for in other words than their name, or in the other language. */
const KINDS = [
  /phone|mobile|\bcell\b|\btel\b|whatsapp|zalo|sđt|điện thoại|di động/iu,
  /e-?mail|thư điện tử/iu,
  /birth|\bborn\b|how old|\bage\b|sinh nhật|ngày sinh|năm sinh|sinh năm|bao nhiêu tuổi/iu,
  /address|where does .* live|địa chỉ|sống ở đâu/iu,
  /web ?site|\burl\b|trang web/iu,
];
/** An e-mail address or the address of a page is not where somebody lives. */
const withoutAddress = (question: string) => question.replace(/(e-?mail|web ?site) address(?:es)?/giu, '$1').replace(/web address(?:es)?/giu, 'website')
  .replace(/địa chỉ (?=e-?mail|mail|thư điện tử|trang web)/giu, '').replace(/địa chỉ web(?:site)?/giu, 'website');
/** A question for whatever is not there. */
const ALL = /\b(?:missing|empty|blank|incomplete|lacks?|not filled)\b|thiếu|còn trống|bỏ trống|để trống|chưa điền|chưa có gì/iu;
/** Its name stands in questions that do not ask for the field: "What do you know about Alder Books?" */
const SAID_OFTEN: ReadonlySet<string> = new Set(['about']);
/** The most fields in the line: of records the question names, and of all others. What is left out is counted, as nothing else tells of it. */
const FIELDS = { named: 24, any: 6 } as const;

/**
 * What the question asks for and the records do not have, looked up here: empty fields are not sent, as a model lists them where
 * nobody asked, and without a word about it a small one gave an e-mail address as the phone number. Of the records the question
 * names, or else of all in the request. A linked record that may not be read is not called empty, and neither is a field that the
 * record has a fact for, such as a number that was ended: the facts stand with the record and say what holds.
 *
 * For a named record it stands after the question: above it, the e-mail address still became the phone number. Without a name,
 * as in "Who has no phone number?", it stands above: after the question, somebody who has one was listed too.
 */
export function emptyFields(store: Store, question: string, ids: readonly string[], access: Pick<RecordAccess, 'read'>, numberOf: (id: string) => number | undefined, language: Locale): { above: string; after: string } {
  const asked = withoutAddress(question.normalize('NFC'));
  const plain = plainWords(asked);
  const all = ALL.test(asked);
  const kinds = KINDS.filter((kind) => kind.test(asked));
  const namesOf = (field: Field, name: string) => [field.label.normalize('NFC'), name.normalize('NFC')];
  /** By the names a person sees: "How many people work there?" does not ask for "Key people", whose key is `people`. */
  const wanted = (field: Field, name: string) => {
    const names = namesOf(field, name);
    return all || (!SAID_OFTEN.has(field.key) && names.some((name) => { const words = plainWords(name); return words.trim() && plain.includes(words); }))
      || kinds.some((kind) => [...names, field.key.replaceAll('_', ' ')].some((name) => kind.test(name)));
  };
  // The same states that go along with a record.
  const facts = store.db.query("SELECT field, label FROM facts WHERE record_id = ? AND state IN ('current', 'past')");
  const there = ids.flatMap((id) => { const record = numberOf(id) === undefined ? null : access.read(id); return record ? [record] : []; });
  const named = new Set(there.length ? namedRecords(store, question, there) : []);
  const empty = new Map<string, number[]>();
  for (const { id, collectionId, data } of there) if (!named.size || named.has(id)) {
    const collection = store.getCollection(collectionId);
    const told = (facts.all(id) as { field: string | null; label: string }[]).map((fact) => ({ field: fact.field, words: plainWords(fact.label.normalize('NFC')).trim() }));
    const hasFact = (field: Field, name: string) => told.some((fact) => fact.field === field.key || (fact.words && namesOf(field, name).some((own) => plainWords(own).trim() === fact.words)));
    for (const field of collection.fields) {
      const name = fieldWords(collection, field, language);
      if (isEmpty(data[field.key]) && wanted(field, name) && !hasFact(field, name)) empty.set(name, [...empty.get(name) ?? [], numberOf(id)!]);
    }
  }
  const most = named.size ? FIELDS.named : FIELDS.any;
  const said = [...empty].slice(0, most).map(([label, numbers]) => `${JSON.stringify(label.slice(0, 40))} in ${ranges(numbers.toSorted((a, b) => a - b))}`);
  const more = empty.size - said.length;
  const line = (start: string) => `\n${start}: nothing is recorded for ${said.join(', for ')}${more > 0 ? `, and for ${more} more ${more === 1 ? 'field' : 'fields'} not named here` : ''}.`;
  return { above: said.length && !named.size ? line('Looked up by Lumen') : '', after: said.length && named.size ? line('Looked up by Lumen for this question') : '' };
}
