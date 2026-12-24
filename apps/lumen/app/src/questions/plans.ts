import type { Field, RecordData } from '../domain/fields';
import { finished, TASKS, unfinished } from '../guidance/facts';
import { dayOf } from '../ui/lib/dates';
import { dueField } from '../ui/lib/due-field';
import type { Doc } from './corpus';
import { base, nameable } from './finders';
import type { Steps } from './steps';
import type { Finding, FindingKind } from './types';

/** Kinds that are read from the fields of a dataset. They change from day to day, so no model is asked to word them. */
export const PLANS: ReadonlySet<FindingKind> = new Set(['due', 'open']);
const DAYS = 7;
/** One dataset as its records are written, not as text. */
export interface Dataset { id: string; name: string; fields: Field[]; entries: { doc: Doc; data: RecordData }[] }

/**
 * What is due in the next seven days and what is still open. Only a dataset with a field for that can tell: a day by which something
 * is due, or a status. What is written in a text is never taken for either.
 */
export function* planned(datasets: readonly Dataset[], today: string): Steps<Finding[]> {
  const found: Finding[] = [];
  const last = new Date(dayOf(today)! + (DAYS - 1) * 86_400_000).toISOString().slice(0, 10);
  for (const { id, name, fields, entries } of datasets) {
    const [due, what] = [dueField(fields), id === TASKS ? '' : name.trim()];
    if (what && !nameable(what)) continue;
    const soon: { doc: Doc; day: string }[] = [];
    const open: Doc[] = [];
    let over = 0;
    for (const { doc, data } of entries) {
      yield;
      if (finished(fields, data)) { over += 1; continue; }
      const day = due && dayOf(data[due.key]) !== null ? String(data[due.key]).trim() : undefined;
      if (day && day >= today && day <= last) soon.push({ doc, day });
      if (unfinished(fields, data)) open.push(doc);
    }
    soon.sort((a, b) => a.day < b.day ? -1 : a.day > b.day ? 1 : 0);
    if (soon.length) found.push(of('due', what, soon.map(({ doc }) => doc), [last]));
    // Where nothing was ever finished, everything is open, and asking which says nothing.
    if (open.length > 1 && over) found.push(of('open', what, open, []));
  }
  return found.sort((a, b) => b.records.length - a.records.length);
}
const of = (kind: FindingKind, what: string, docs: readonly Doc[], days: string[]): Finding => ({
  ...base(docs.map((doc) => ({ doc, cells: [], line: doc.title })), { kind, score: 0, who: [], what, values: {} }), days, quotes: docs.slice(0, 3).map(({ id, title }) => ({ record: id, text: title.slice(0, 240) })),
});
