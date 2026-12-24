import type { Store } from '../db/store';
import { tableKind } from '../previews/kinds';

/** Texts that are compared, and the fewest that say anything. */
const COMPARED = 24;
const ENOUGH = 5;
/** Topics are found in this much of a text. */
const START = 20_000;
const LOOKED = 200;
const LETTER = /[\p{L}\p{N}]/u;

const plain = (text: string) => text.normalize('NFC').toLowerCase();

/** How often a word or phrase stands in a text as a whole, up to `most` times. */
function times(text: string, label: string, most = Number.POSITIVE_INFINITY) {
  let n = 0;
  for (let at = text.indexOf(label); at >= 0 && n < most; at = text.indexOf(label, at + label.length)) {
    if (!LETTER.test(text[at - 1] ?? ' ') && !LETTER.test(text[at + label.length] ?? ' ')) n += 1;
  }
  return n;
}

/**
 * The topics that tell one text from the others. A word that stands in more than half of them, as "yeah" does in talks, says
 * nothing about one. It is measured in the texts themselves, so it holds in every language and for every kind of text.
 */
export function telling(topics: readonly string[], own: string, others: readonly string[]): string[] {
  if (others.length < ENOUGH) return [...topics];
  const known = new Map<string, boolean>();
  const common = (label: string) => {
    let answer = known.get(label);
    if (answer === undefined) known.set(label, answer = others.filter((text) => times(text, label, 1)).length * 2 > others.length);
    return answer;
  };
  return topics.filter((topic) => {
    const label = plain(topic);
    if (common(label)) return false;
    const words = label.split(' ');
    if (words.length < 2 || !words.every(common)) return true;
    // Two such words that only happen to meet are no phrase. Two that mostly come together are, as syllables do in Vietnamese.
    return times(own, label) * 2 >= Math.min(...words.map((word) => times(own, word)));
  });
}

/** Leaves out of each file's topics what the texts next to it say too: first those of its source, then others of the project. Nothing is kept or changed. */
export function tellingTopics(store: Store, source: string, files: readonly { path: string; id: string; topics: string }[]): Map<string, string> {
  const texts = files.filter(({ path, topics }) => topics && !tableKind(path));
  const shown = new Map(files.map(({ id, topics }) => [id, topics]));
  if (!texts.length) return shown;
  const near = (store.db.query(`SELECT f.path, r.id FROM mind_files f JOIN records r ON r.id = f.record_id AND r.deleted = 0 JOIN collections c ON c.id = r.collection_id AND c.deleted = 0
    WHERE f.state = 'done' ORDER BY f.source_id = ? DESC, f.updated_at DESC, f.rowid DESC LIMIT ?`).all(source, LOOKED) as { path: string; id: string }[]).filter(({ path }) => !tableKind(path)).slice(0, COMPARED);
  const read = store.db.query(`SELECT substr(coalesce(json_extract(data, '$.text'), ''), 1, ${START}) AS text FROM records WHERE id = ?`);
  const textOf = (id: string) => plain((read.get(id) as { text: string } | null)?.text ?? '');
  const others = near.map(({ id }) => textOf(id)).filter(Boolean);
  for (const { id, topics } of texts) shown.set(id, telling(topics.split(', '), textOf(id), others).join(', '));
  return shown;
}
