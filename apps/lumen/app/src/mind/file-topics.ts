import { MAY_BE_HIDDEN } from '../data/mail-notes';
import { withoutNotes } from '../data/picture-words';
import type { Store } from '../db/store';
import { csvTable } from '../previews/csv';
import { tableKind, wordsKind } from '../previews/kinds';
import { mailOf } from '../previews/written';
import { meaningful, topics } from './terms';

const MOST = 5;
const WORD = /[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu;
const wordsOf = (text: string) => (text.normalize('NFC').toLowerCase().match(WORD) ?? []);

/** Every word of the names in the project's contacts, as written, so "Long" does not take "long-term" away. */
export function namesOf(store: Store): (() => ReadonlySet<string>) {
  let kept: { key: string; names: ReadonlySet<string> } | undefined;
  const FROM = "FROM records r JOIN collections c ON c.id = r.collection_id WHERE c.kind = 'contacts' AND c.deleted = 0 AND r.deleted = 0";
  return () => {
    const { n, last } = store.db.query(`SELECT count(*) AS n, max(r.updated_at) AS last ${FROM}`).get() as { n: number; last: number | null };
    const key = `${n} ${last}`;
    if (kept?.key !== key) {
      const rows = store.db.query(`SELECT json_extract(r.data, '$."' || json_extract(c.fields, '$[0].key') || '"') AS name ${FROM}`).all() as { name: unknown }[];
      kept = { key, names: new Set(rows.flatMap(({ name }) => typeof name === 'string' ? wordsOf(name).filter((word) => word.length > 1) : [])) };
    }
    return kept.names;
  };
}

/** The names of columns and sheets, in the order of the file. What stands in the cells is values, not what a file is about. */
function headings(text: string, kind: 'csv' | 'xlsx') {
  if (kind === 'csv') return csvTable(text.slice(0, 64_000), { cut: true }).columns.map(({ name }) => name);
  // What was left out stands above the first sheet, in a line of Lumen's own.
  const lines = text.replace(/^Not read: [^\n]*\n\n/, '').split('\n');
  // A sheet begins with its name alone in a line, and the row below names its columns.
  const starts = lines.flatMap((line, index) => line.trim() && !line.includes('\t') && lines[index + 1]?.includes('\t') && (!index || lines[index - 1]!.includes('\t')) ? [index] : []);
  return [...starts.map((index) => lines[index]!), ...starts.flatMap((index) => lines[index + 1]!.split('\t'))];
}

/** What an email says, without its addresses and what its sender puts below every one. */
function letter(text: string) {
  const mail = mailOf(text);
  if (!mail) return { said: text, names: [] as string[] };
  // The word before what a picture shows is Lumen's own, and so is the mark.
  const body = mail.body.replaceAll(MAY_BE_HIDDEN, ' ').replace(/\[Picture: ([^\]\n]*)\]/g, '$1').split(/^-- ?$/m)[0]!.split('\n').filter((line) => !/\S@\S/.test(line)).join('\n');
  return { said: `${mail.subject}\n${body}`, names: mail.about.filter(({ label }) => label !== 'date').flatMap(({ value }) => wordsOf(value.replace(/<[^>]*>|\S+@\S+/g, ' '))) };
}

/** Topics for the text of a file. Never a person: names say who, not what. */
export function fileTopics(text: string, path: string, people: ReadonlySet<string>): string[] {
  const kind = wordsKind(path);
  const { said, names } = kind === 'mail' ? letter(text) : { said: withoutNotes(text), names: [] as string[] };
  const own = new Set(names);
  const named = (label: string) => wordsOf(label).some((word) => people.has(word) || own.has(word));
  const table = tableKind(path);
  if (!table) return topics(said, MOST, named);
  const found = new Map<string, string>();
  for (const heading of headings(text, table)) {
    const label = heading.replace(/[_,\s]+/g, ' ').trim();
    // "Sheet1" and "Column 2" are names that a program gave.
    if (!label || label.length > 40 || /^\p{L}+ ?\d+$/u.test(label) || !(label.match(WORD) ?? []).some(meaningful) || named(label)) continue;
    if (!found.has(label.toLowerCase())) found.set(label.toLowerCase(), label);
    if (found.size === MOST) break;
  }
  return [...found.values()];
}

/** Whether Lumen found these topics in the text itself, now or in the way it did before. Otherwise somebody typed them. */
export const foundIn = (written: unknown, text: string, path: string, people: ReadonlySet<string>) => {
  const said = String(written ?? '').trim();
  return said === topics(text).join(', ') || said === fileTopics(text, path, people).join(', ');
};
