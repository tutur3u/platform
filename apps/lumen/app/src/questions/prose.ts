import { content, fold } from '../domain/words';
import { codesIn, keyOf, momentsIn, namesIn, timesIn } from './cells';
import { type Corpus, type Doc, dayOfName, rowText, type Token } from './corpus';
import { nameable } from './finders';
import { grouped, type Steps } from './steps';
import type { Finding, Quote } from './types';

const DAY = 86_400_000;
const short = (line: string) => rowText({ cells: [], line });
export const plainKey = (text: string) => ` ${fold(text).join(' ')} `;

export interface DayLine { doc: Doc; text: string; day: string; times: string[] }

/** Lines outside of tables that name a day. A line without one belongs to the day of the file's name, or to the last day above it. */
export function* dayLines(corpus: Corpus): Steps<DayLine[]> {
  const found: DayLine[] = [];
  for (const doc of corpus.docs.values()) {
    let day = dayOfName(doc);
    for (const line of doc.lines) {
      yield;
      if (doc.tabled.has(line) || line.trim().length < 4) continue;
      const moments = momentsIn(line, doc.order, doc.year);
      if (moments.length === 1) ({ day } = moments[0]!);
      if (day && moments.length < 2) found.push({ doc, text: line, day, times: timesIn(line) });
      if (found.length > 60_000) return found;
    }
  }
  return found;
}

/** Rare names and codes that lead from one file to another which never says so. */
export function* shared(corpus: Corpus): Steps<Finding[]> {
  const { docs, tokens } = corpus;
  if (docs.size < 6) return [];
  const titles = new Map([...docs.values()].map((doc) => [doc.id, plainKey(doc.title)]));
  const texts = new Map<string, string>();
  const textOf = (doc: Doc) => texts.get(doc.id) ?? texts.set(doc.id, plainKey(doc.text)).get(doc.id)!;
  const tells = (from: Doc, to: Doc) => { const title = titles.get(to.id)!; return title.trim().length > 3 && textOf(from).includes(title); };
  // Where most codes of one form stand in several files, such as the bills in two books, that is how the files work and says nothing.
  const forms = new Map<string, { all: number; several: number }>();
  const formOf = (text: string) => keyOf(text).replace(/\d+/g, '0');
  for (const { code, text, docs: own } of tokens.values()) if (code) {
    yield;
    const form = forms.get(formOf(text)) ?? forms.set(formOf(text), { all: 0, several: 0 }).get(formOf(text))!;
    form.all += 1;
    if (own.size > 1) form.several += 1;
  }
  const usual = ({ code, text }: Token) => { const form = code ? forms.get(formOf(text)) : undefined; return form !== undefined && form.all >= 6 && form.several > form.all * 0.4; };
  const groups = new Map<string, { ids: string[]; tokens: Token[]; score: number }>();
  for (const token of tokens.values()) {
    yield;
    const ids = [...token.docs.keys()];
    if (ids.length < 2 || ids.length > 4 || !nameable(token.text) || corpus.labels.has(keyOf(token.text)) || corpus.marks.has(keyOf(token.text)) || usual(token)) continue;
    // A line that stands the same way in several files, such as a note on who may read them, is about none of them.
    if (new Set([...token.docs.values()].map(keyOf)).size < ids.length) continue;
    const places = new Set(ids.map((id) => docs.get(id)!.place));
    // Records of one dataset, or files of one folder, are together already.
    if (places.size < 2) continue;
    const key = [...ids].sort().join();
    const group = groups.get(key) ?? groups.set(key, { ids, tokens: [], score: Math.log(docs.size / ids.length) + Math.min(2, places.size - 1) }).get(key)!;
    group.tokens.push(token);
    // A second thing in common makes it likelier, many are a list that both hold.
    group.score += group.tokens.length === 2 ? 0.5 : group.tokens.length > 5 ? -1 : 0;
    if (token.code) group.score += 0.5;
  }
  const found: Finding[] = [];
  for (const { ids, tokens: common, score } of groups.values()) {
    yield;
    const own = ids.map((id) => docs.get(id)!);
    // Files that all lead to each other by name tell it themselves. One that stands apart does not.
    const led = new Set([own[0]!]);
    for (const one of led) for (const other of own) if (one !== other && (tells(one, other) || tells(other, one))) led.add(other);
    if (led.size === own.length) continue;
    const best = [...common].sort((a, b) => Number(b.code) - Number(a.code) || b.text.length - a.text.length)[0]!;
    const quotes: Quote[] = ids.slice(0, 4).map((id) => ({ record: id, text: short(best.docs.get(id)!) }));
    // Where each file only holds the bare name, nothing says what it is about.
    if (quotes.filter(({ text }) => text.length > best.text.length + 8).length < 2) continue;
    found.push({ kind: 'shared', score: Math.min(9, score), records: ids, who: [best.text], values: { one: own[0]!.title, two: own[1]!.title, files: ids.length }, days: [], quotes, near: [], sure: true, ...(own.some(({ cut }) => cut) && { part: true as const }) });
  }
  return found;
}

/** Two files about the same day and the same thing that name other times. Whether they disagree, only a reader can tell. */
export function* otherTimes(corpus: Corpus, lines: readonly DayLine[]): Steps<Finding[]> {
  const counts = new Map<string, number>();
  const wordsOf = (doc: Doc) => new Set(fold(`${doc.title} ${doc.text}`).filter((word) => word.length > 2 && content(word)));
  const words = new Map<Doc, Set<string>>();
  for (const doc of corpus.docs.values()) { yield; words.set(doc, wordsOf(doc)); }
  for (const own of words.values()) for (const word of own) counts.set(word, (counts.get(word) ?? 0) + 1);
  const rare = (word: string) => (counts.get(word) ?? 0) <= Math.max(4, corpus.docs.size * 0.05);
  const found: Finding[] = [];
  for (const [day, own] of Map.groupBy(lines.filter(({ times }) => times.length > 0 && times.length < 4), ({ day }) => day)) {
    const docs = [...Map.groupBy(own, ({ doc }) => doc)];
    if (docs.length < 2 || docs.length > 12) continue;
    for (const [index, [one, first]] of docs.entries()) for (const [two, second] of docs.slice(index + 1)) {
      yield;
      const together = [...words.get(one)!].filter((word) => rare(word) && words.get(two)!.has(word));
      const times = [new Set(first.flatMap(({ times }) => times)), new Set(second.flatMap(({ times }) => times))] as const;
      if (together.length < 2 || [...times[0]].some((time) => times[1].has(time))) continue;
      found.push({ kind: 'times', score: Math.min(9, 2 + together.reduce((sum, word) => sum + Math.log(corpus.docs.size / counts.get(word)!) / 3, 0)), records: [one.id, two.id], who: together.slice(0, 3), values: { one: [...times[0]].join(', '), two: [...times[1]].join(', ') }, days: [day],
        quotes: [{ record: one.id, text: short(first[0]!.text) }, { record: two.id, text: short(second[0]!.text) }], near: [], sure: false, ...((one.cut || two.cut) && { part: true as const }) });
    }
  }
  return found.sort((a, b) => b.score - a.score).slice(0, 12);
}

const SAID = /^(?:\[?[\d./:,\s-]{4,24}(?:[AP]M)?\]?\s*[-–|]?\s*)?(\p{L}[^:\n]{0,40}):\s+(\S.*)$/iu;
const ASKS = /[?？؟][\s"'”’)]*$/u;

/** A question somebody wrote in a chat after which nobody else wrote anything. */
export function* unanswered(corpus: Corpus): Steps<Finding[]> {
  const found: Finding[] = [];
  for (const doc of corpus.docs.values()) { yield; found.push(...waitingIn(doc)); }
  return found;
}
function waitingIn(doc: Doc): Finding[] {
  if (!doc.file || doc.cut || doc.tabled.size > doc.lines.length / 2) return [];
  const said = doc.lines.flatMap((line) => { const match = SAID.exec(line); return match ? [{ who: match[1]!.trim(), text: match[2]!.trim(), line }] : []; });
  const people = Map.groupBy(said, ({ who }) => keyOf(who));
  // A letter has lines with a colon too, but its senders do not come back.
  if (said.length < 6 || people.size < 2 || people.size > said.length / 2 || said.length < doc.lines.filter((line) => line.trim()).length * 0.5) return [];
  const last = said.at(-1)!;
  const end = said.slice(said.findLastIndex(({ who }) => keyOf(who) !== keyOf(last.who)) + 1);
  const asked = end.findLast(({ text }) => ASKS.test(text) && text.length > 12);
  if (!asked || !nameable(asked.who)) return [];
  return [{ kind: 'unanswered', score: 6, records: [doc.id], who: [asked.who], values: { file: doc.title, question: asked.text.slice(0, 160) }, days: [], quotes: [{ record: doc.id, text: short(asked.line) }], near: [], sure: true }];
}

/** Adds the records that may explain a finding: they hold the same rare name or code, or tell of the same day or the two before and after it. */
export function* lookAround(corpus: Corpus, lines: readonly DayLine[]): Steps<(finding: Finding) => Finding> {
  const { docs, tokens } = corpus;
  const most = Math.max(5, docs.size * 0.06);
  const days = yield* grouped(lines, ({ day }) => day);
  return (finding: Finding): Finding => {
    const scores = new Map<string, { score: number; line: string }>();
    const own = new Set(finding.records);
    const add = (id: string, score: number, line: string) => {
      if (own.has(id) || !line.trim()) return;
      const known = scores.get(id);
      scores.set(id, { score: score + (known?.score ?? 0), line: known && known.score >= score ? known.line : line });
    };
    const about = new Set([...finding.who, ...finding.quotes.flatMap(({ text }) => [...codesIn(text), ...namesIn(text)])].map(keyOf));
    for (const key of about) {
      const token = tokens.get(key);
      if (token && token.docs.size <= most) for (const [id, line] of token.docs) add(id, Math.log(docs.size / token.docs.size), line);
    }
    if (finding.days.length && finding.days.length <= 3) for (const day of finding.days) {
      for (let step = -2; step <= 2; step += 1) {
        const near = days.get(new Date(Date.parse(`${day}T00:00:00Z`) + step * DAY).toISOString().slice(0, 10)) ?? [];
        const all = Map.groupBy(near, ({ doc }) => doc.id);
        if (all.size <= 12) for (const [id, own] of all) {
          const line = own.find(({ text }) => scores.has(id) || [...about].some((key) => keyOf(text).includes(key))) ?? own[0]!;
          add(id, step === 0 ? 2 : 1, line.text);
        }
      }
    }
    const best = [...scores].sort((a, b) => b[1].score - a[1].score || (a[0] < b[0] ? -1 : 1)).filter(([, { score }]) => score >= 2).slice(0, 3);
    return { ...finding, near: best.map(([id]) => id), quotes: [...finding.quotes, ...best.map(([id, { line }]) => ({ record: id, text: short(line) }))] };
  };
}
