import { fill, type Lang, partsOf, type Wording, wording } from './sets';
import type { World } from './world';

/** What an answer must hold. `any` values are alternatives; every group must be met. */
export type Value = { text: string } | { number: number } | { date: string };
export type Kind = 'lookup' | 'budget' | 'moved' | 'why' | 'action' | 'order' | 'table' | 'long' | 'person' | 'hop' | 'crosslang' | 'unanswerable'
  /** A dated total, two dated totals, names without a total, a stated zero, a full list, and Lumen's own records on a topic and in all. */
  | 'total' | 'changed' | 'partial' | 'zero' | 'list' | 'records' | 'library';
export interface Question {
  id: string; kind: Kind; lang: Lang; ask: string;
  accept: Value[][];
  /** For a question about a total that nothing states: how many people or records there are to name. */
  named?: number;
  /** Lumen's interface language when it is not the question's, and the language to answer in when that is not the question's. Null: either. */
  interface?: Lang; answerIn?: Lang | null;
  /** Out-of-date or near-miss values. Giving one without the right value is a wrong answer. */
  reject: Value[];
}

type Ask = Omit<Question, 'id'>;

export function questions(world: World, insurance: { project: string; amount: number }[], codes: { en: string; vi: string }): Question[] {
  const { projects, persons, set } = world;
  const out: Ask[] = [];
  const add = (kind: Kind, lang: Lang, ask: string, accept: Value[][], reject: Value[] = []) => out.push({ kind, lang, ask, accept, reject });
  const text = (value: string): Value[][] => [[{ text: value }]];
  for (const [index, p] of projects.entries()) {
    const q = (kind: Wording) => wording(set, p.lang, kind, { name: p.name, client: p.client, item: p.item, task: p.helperTask });
    if (index % 2 === 0) {
      add('budget', p.lang, q('budget'), [[{ number: p.budget }]], [{ number: p.oldBudget }]);
      add('why', p.lang, q('why'), text(p.reason[1]));
      add('table', p.lang, q('table'), [[{ number: insurance.find((row) => row.project === p.name)!.amount }]]);
    } else {
      add('lookup', p.lang, q('lookup'), text(p.lead));
      add('order', p.lang, q('order'), [[{ number: p.quantity }]], [{ number: p.quantity - 40 }]);
      add('action', p.lang, q('action'), text(p.helper));
    }
    add('moved', p.lang, q('moved'), [[{ date: p.finalDate }]], [{ date: p.firstDate }]);
  }
  for (const person of persons) {
    add('person', person.lang, wording(set, person.lang, person.fact, { name: person.name }), text(person.value));
  }
  // The person is named only in the minutes, and the allergy only in the person's own note.
  for (const lang of ['en', 'vi'] as const) {
    const p = projects.find((item) => item.lang === lang)!;
    add('hop', lang, wording(set, lang, 'hop', { task: p.helperTask, name: p.name }),
      text(persons.find((person) => person.name === p.helper)!.value));
  }
  const en = projects.find((p) => p.lang === 'en')!;
  const vi = projects.find((p) => p.lang === 'vi')!;
  add('crosslang', 'vi', wording(set, 'vi', 'client', { name: en.name }), text(en.client));
  add('crosslang', 'en', wording(set, 'en', 'client', { name: vi.name }), text(vi.client));
  add('long', 'en', wording(set, 'en', 'long'), text(codes.en));
  add('long', 'vi', wording(set, 'vi', 'long'), text(codes.vi));
  const { unknown, silent } = partsOf(set);
  for (const [lang, first, second] of [['en', en, projects[1]!], ['vi', vi, projects[5]!]] as const) {
    const places = { lead: first.lead, client: first.client, name: first.name, second: second.lead, unknown: unknown[lang] };
    for (const text of silent[lang]) add('unanswerable', lang, fill(text, places), []);
  }
  return out.map((question, index) => ({ id: `${set}-${String(index + 1).padStart(2, '0')}`, ...question }));
}
