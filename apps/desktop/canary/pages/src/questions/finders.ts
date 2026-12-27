import { calendarOnly, keyOf, numberText } from './cells';
import { atLeast, drawn, median, spread, step } from './chance';
import { type Column, type Corpus, type Family, type Row, rowText } from './corpus';
import { atOnce, grouped, mapped, type Steps } from './steps';
import type { Finding, Quote } from './types';

const weekday = (day: string) => new Date(`${day}T00:00:00Z`).getUTCDay();
/** How many of these days fall on each day of the week. */
const perWeekday = (days: readonly string[]) => { const counts = Array.from({ length: 7 }, () => 0); for (const day of days) counts[weekday(day)]! += 1; return counts; };
const dayAfter = (day: string, n = 1) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
export const unique = <T>(values: Iterable<T>) => [...new Set(values)];
/** Names a sentence can hold. One with a question or a whole sentence in it is no name. */
export const nameable = (text: string) => text.length > 0 && text.length <= 60 && !/[?!\n<>{}]|:\/\/|[.:]$|[•*]{2}/.test(text) && text.split(/\s+/).length <= 8 && !calendarOnly(text);

export const quotes = (rows: readonly Row[], family: Family, most = 3): Quote[] => rows.slice(0, most).map((row) => ({ record: row.doc.id, text: rowText(row, family.wide || family.key.startsWith('dataset|') ? undefined : family.head) }));
export const base = (rows: readonly Row[], rest: Partial<Finding> & Pick<Finding, 'kind' | 'score' | 'who' | 'values'>): Finding => ({
  records: unique(rows.map(({ doc }) => doc.id)), days: unique(rows.flatMap(({ day }) => day ?? [])).sort(), quotes: [], near: [], sure: true,
  ...(rows.some(({ doc }) => doc.cut) && { part: true as const }), ...rest,
});

/** Columns that name whom or what a row is about: each name comes back, and there are several. */
const naming = ({ columns, rows }: Family) => columns.filter(({ type, distinct, filled, mark }) => !mark && (type === 'name' || type === 'code') && distinct >= 2 && filled >= rows.length * 0.6);
/** The first column with a name in it, for the sentence. */
const subject = (family: Family, row: Row) => family.columns.filter(({ type, mark }) => !mark && (type === 'name' || type === 'code')).map(({ at }) => row.cells[at] ?? '').find((cell) => nameable(cell) && cell.length <= 40 && !/[,;]/.test(cell) && cell.split(/\s+/).length <= 6);

/** A code alone tells nobody what it stands for. The name in the same row does, where nearly every row has its own. */
export function aboutOf(family: Family, rows: readonly Row[], who: string): Record<string, string> {
  if (!/\d/.test(who) || /\s/.test(who)) return {};
  const column = family.columns.find(({ type, distinct, filled }) => type === 'name' && distinct >= filled * 0.5);
  const names = column ? unique(rows.map(({ cells }) => cells[column.at] ?? '')) : [];
  return names.length === 1 && nameable(names[0]!) && names[0]!.length <= 40 && keyOf(names[0]!) !== keyOf(who) ? { about: names[0]! } : {};
}
/** The file a finding stands in, when there is one. A record of a dataset is a row, and names no place. */
const fileOf = (rows: readonly Row[]): Record<string, string> => { const docs = unique(rows.map(({ doc }) => doc)); return docs.length === 1 && docs[0]!.file && docs[0]!.title ? { file: docs[0]!.title } : {}; };

/** Rows that are marked in some way: every row, one value of a column with few values, or numbers far above the usual. */
interface Mark { label: string; value: string; column?: number; rows: Set<Row> }
function* marksOf(family: Family): Steps<Mark[]> {
  const { rows, columns } = family;
  const marks: Mark[] = [{ label: '', value: '', rows: new Set(rows) }];
  for (const { at, label, type, distinct, numbers } of columns) {
    yield;
    if ((type === 'name' || type === 'text' || type === 'code') && distinct >= 2 && distinct <= 10) {
      for (const [, own] of yield* grouped(rows.filter(({ cells }) => cells[at]), ({ cells }) => keyOf(cells[at]!))) {
        if (nameable(own[0]!.cells[at]!) && own.length >= 4 && own.length <= rows.length * 0.35) marks.push({ label, value: own[0]!.cells[at]!, column: at, rows: new Set(own) });
      }
    }
    if (type !== 'number' && type !== 'time') continue;
    const known = numbers.filter((value): value is number => value !== undefined);
    if (known.length < 12) continue;
    const [middle, wide] = [median(known), spread(known)];
    const high = rows.filter((_, index) => numbers[index] !== undefined && numbers[index]! > middle + 3 * wide);
    if (high.length >= 4 && high.length <= rows.length * 0.35) marks.push({ label, value: '>', column: at, rows: new Set(high) });
  }
  return marks;
}

const PAIRS = Array.from({ length: 7 }, (_, a) => Array.from({ length: 7 - a }, (_, b) => a === a + b ? [a] : [a, a + b])).flat();

/** The same names on the same days of the week, much more often than the days alone would explain. */
export function* rhythms(family: Family): Steps<Finding[]> {
  if (family.calendar.length < 8 || family.docs.some(({ cut }) => cut && family.docs.length > 1)) return [];
  const found: { finding: Finding; rows: Set<Row>; rank: number }[] = [];
  const everyone = perWeekday(family.calendar);
  const named = new Map<number, Map<string, Row[]>>();
  for (const { at } of naming(family)) named.set(at, yield* grouped(family.rows.filter(({ cells, day }) => cells[at] && day), ({ cells }) => keyOf(cells[at]!)));
  for (const mark of yield* marksOf(family)) for (const { at, type } of naming(family)) {
    if (at === mark.column) continue;
    const all = named.get(at)!;
    if (all.size < 2 || all.size > 2_000) continue;
    const groups = new Map<string, { names: string[]; rows: Row[]; score: number; hits: number; of: number; days: number[] }>();
    for (const rows of all.values()) {
      yield;
      const own = rows.filter((row) => mark.rows.has(row));
      const days = unique(own.map(({ day }) => day!));
      const always = unique(rows.map(({ day }) => day!));
      // Where someone only ever stands with this mark, the mark says nothing about the days.
      if (mark.label && own.length === rows.length && !family.wide && always.length < 8) continue;
      // Who is there every day has that person's own days to compare with. Otherwise the days of the whole table count.
      const usual = mark.label && always.length >= 8 ? always : family.calendar;
      if (days.length < 4 || days.length > usual.length * 0.7) continue;
      const [there, possible] = [perWeekday(days), usual === always ? perWeekday(always) : everyone];
      let best: { days: number[]; hits: number; score: number } | undefined;
      for (const pair of PAIRS) {
        const hits = pair.reduce((sum, one) => sum + there[one]!, 0);
        const share = pair.reduce((sum, one) => sum + possible[one]!, 0) / usual.length;
        if (hits < 4 || hits < days.length * 0.75 || !share || share > 0.6 || pair.some((one) => !there[one])) continue;
        // Many names and many pairs of days were tried, so one of them fits by chance now and then.
        const score = -Math.log(atLeast(days.length, hits, share) * PAIRS.length * all.size);
        if (!best || score > best.score) best = { days: pair, hits, score };
      }
      const name = own[0]?.cells[at];
      if (!best || !name || !nameable(name)) continue;
      const key = best.days.join();
      const group = groups.get(key) ?? groups.set(key, { names: [], rows: [], score: Math.log(all.size), hits: 0, of: 0, days: best.days }).get(key)!;
      // Each name was corrected for all names. Together they are far less likely than each alone.
      if (best.score + Math.log(all.size) < 2) continue;
      group.names.push(name); group.rows.push(...own); group.hits += best.hits; group.of += days.length;
      group.score += best.score;
    }
    for (const group of groups.values()) // One person alone needs more cases than several who agree.
    if (group.score >= 3 && group.names.length && (group.names.length > 1 || group.hits >= 5)) found.push({ rows: new Set(group.rows), rank: Number(type === 'name') * 2 + Number(Boolean(mark.value)), finding: base(group.rows, {
      kind: 'rhythm', score: Math.min(25, group.score), who: group.names, what: mark.label,
      values: { hits: group.hits, of: group.of, ...(mark.value && mark.value !== '>' && { state: mark.value }), ...(mark.value === '>' && { high: family.columns[mark.column!]!.type }), weekdays: group.days.join() },
      quotes: quotes(group.rows, family),
    }) });
  }
  // "Late" on Tuesdays and who is late on Tuesdays are one finding, and the one with names says more.
  const best: typeof found = [];
  for (const one of found.sort((a, b) => b.rank - a.rank || b.finding.score - a.finding.score)) {
    yield;
    const same = (other: typeof one) => other.finding.values.weekdays === one.finding.values.weekdays && [...one.rows].filter((row) => other.rows.has(row)).length >= Math.min(one.rows.size, other.rows.size) * 0.5;
    if (!best.some(same)) best.push(one);
  }
  return best.map(({ finding }) => finding);
}

const spoken = (value: number, time: boolean) => time ? `${String(Math.floor(value / 60)).padStart(2, '0')}:${String(Math.round(value) % 60).padStart(2, '0')}` : Number(value.toPrecision(value >= 1_000 ? 4 : 3));
/** Numbers that only count the rows, or name them, are no measurement. */
function measures(family: Family) {
  return family.columns.filter(({ type, numbers, label, filled }) => {
    if ((type !== 'number' && type !== 'time') || filled < 8 || (!label && !family.wide) || calendarOnly(label)) return false;
    const known = numbers.filter((value): value is number => value !== undefined);
    const steps = known.slice(1).map((value, at) => value - known[at]!);
    return new Set(known).size > 2 && !(steps.filter((value) => value === steps[0] && value !== 0).length > steps.length * 0.8);
  });
}

/** A series that moves to another level on one day and stays there. */
export function* changes(family: Family): Steps<Finding[]> {
  if (family.calendar.length < 2) return [];
  const found: Finding[] = [];
  const groups: { name: string; rows: [Row, number][] }[] = [{ name: '', rows: family.rows.map((row, at) => [row, at]) }];
  for (const { at, distinct } of naming(family)) if (distinct <= 12) {
    for (const rows of (yield* grouped(groups[0]!.rows.filter(([row]) => row.cells[at]), ([row]) => keyOf(row.cells[at]!))).values()) groups.push({ name: rows[0]![0].cells[at]!, rows });
  }
  for (const column of measures(family)) for (const { name, rows } of groups) {
    const points = yield* mapped(rows.filter(([row, at]) => row.day && column.numbers[at] !== undefined), ([row, at]) => ({ row, value: column.numbers[at]!, when: `${row.day} ${String(row.minute ?? 0).padStart(4, '0')}` }));
    const days = yield* grouped(points, ({ row }) => row.day!);
    // A value for each day where there are enough days. A log of a few days is read point by point.
    const daily = days.size >= 8;
    if ((daily ? days.size : points.length) > 1_500) continue;
    const series = daily ? [...days].map(([when, own]) => ({ when, row: own[0]!.row, value: median(own.map(({ value }) => value)) })) : points;
    series.sort((a, b) => a.when < b.when ? -1 : a.when > b.when ? 1 : 0);
    const moved = step(series.map(({ value }) => value), daily ? 3 : 4);
    if (!moved || moved.score < 5 || Math.abs(moved.after - moved.before) < Math.max(Math.abs(moved.before), Math.abs(moved.after)) * 0.05) continue;
    const time = column.type === 'time';
    const around = series.slice(Math.max(0, moved.at - 2), moved.at + 2).map(({ row }) => row);
    found.push({ ...base(rows.map(([row]) => row), { kind: 'change', score: moved.score - Math.log(groups.length), who: nameable(name) ? [name] : [], what: column.label,
      values: { before: spoken(moved.before, time), after: spoken(moved.after, time), from: series[moved.at]!.when.slice(0, 10), ...fileOf(rows.map(([row]) => row)) }, quotes: quotes(around, family, 4) }), days: [series[moved.at]!.row.day!] });
  }
  // One change shows in many parts of a table. The clearest says it.
  return yield* clearest(found);
}
function* clearest(found: readonly Finding[]): Steps<Finding[]> {
  const keep = yield* mapped(found, (one) => !found.some((other) => other !== one && other.what === one.what && other.days[0] === one.days[0] && (other.score > one.score || (other.score === one.score && found.indexOf(other) < found.indexOf(one)))));
  return found.filter((_, at) => keep[at]);
}

/** One value far away from all others of its column. */
export const outliers = (family: Family) => atOnce(farAway(family));
export function* farAway(family: Family): Steps<Finding[]> {
  const found: Finding[] = [];
  const filled = ({ cells }: Row) => cells.filter(Boolean).length;
  const usual = median(yield* mapped(family.rows, filled));
  for (const column of measures(family)) {
    yield;
    const known = column.numbers.flatMap((value, at) => value === undefined ? [] : [{ value, row: family.rows[at]! }]);
    const values = known.map(({ value }) => value);
    const middle = median(values);
    yield;
    const wide = spread(values, middle);
    yield;
    if (!wide) continue;
    const far = known.filter(({ value }) => Math.abs(value - middle) > 8 * wide);
    if (!far.length || far.length > Math.max(2, values.length * 0.03)) continue;
    const rest = values.filter((value) => Math.abs(value - middle) <= 8 * wide);
    // Sums from small to very large, such as those of a budget, are wide by nature. There one has to be far away in size as well.
    const sizes = values.every((value) => value > 0) ? values.map(Math.log) : undefined;
    const [size, sizeWide] = sizes ? [median(sizes), spread(sizes)] : [0, 0];
    const total = rest.reduce((sum, value) => sum + value, 0);
    const [least, largest] = rest.reduce(([low, high], value) => [Math.min(low, value), Math.max(high, value)], [Infinity, -Infinity]);
    const sums = new Map<Row['doc'], number>();
    for (const { row, value } of known) sums.set(row.doc, (sums.get(row.doc) ?? 0) + value);
    // What comes back in the same size each month is usual, however large.
    for (const { value, row } of far.filter((one) => !far.some((other) => other !== one && Math.abs(other.value - one.value) <= Math.abs(one.value) * 0.05))) {
      yield;
      const who = subject(family, row);
      const own = sums.get(row.doc)! - value;
      // The last row often adds up the others. That is no surprise.
      if (!who || (row.last && filled(row) < usual) || (sizes && column.type === 'number' && Math.abs(Math.log(value) - size) <= 5 * sizeWide) || [total, own].some((sum) => Math.abs(value - sum) <= Math.abs(sum) * 0.01)) continue;
      const edge = value > middle ? value / largest : least / value;
      if (Number.isFinite(edge) && edge > 0 && edge < 1.3 && column.type !== 'time') continue;
      const time = column.type === 'time';
      found.push(base([row], { kind: 'outlier', score: Math.min(14, 3 * Math.log(Math.abs(value - middle) / wide)), who: [who], what: column.label,
        values: { value: row.cells[column.at]!, usual: spoken(middle, time), ...aboutOf(family, [row], who), ...fileOf([row]) }, quotes: quotes([row], family) }));
    }
  }
  return found;
}

/** A day missing in a table that has every other one, or a number missing between two neighbours. */
export function* gaps(family: Family): Steps<Finding[]> {
  const found: Finding[] = [];
  const { calendar, rows, docs } = family;
  if (docs.some(({ cut }) => cut)) return found;
  if (calendar.length >= 10 && !family.wide) {
    const [first, last] = [calendar[0]!, calendar.at(-1)!];
    const have = new Set(calendar);
    const span = (Date.parse(last) - Date.parse(first)) / 86_400_000;
    const missing = span > 800 ? [] : Array.from({ length: 7 }, (_, at) => at).flatMap((one) => {
      const days: string[] = [];
      for (let day = first; day <= last; day = dayAfter(day)) if (weekday(day) === one) days.push(day);
      const without = days.filter((day) => !have.has(day));
      return days.length >= 3 && without.length && without.length <= days.length * 0.2 ? without : [];
    }).sort();
    if (missing.length && missing.length <= 3) {
      const around = rows.filter(({ day }) => day === dayAfter(missing[0]!, -1) || day === dayAfter(missing[0]!));
      found.push({ ...base(around.length ? around : rows.slice(0, 1), { kind: 'gap', score: 4 + Math.log(calendar.length / missing.length), who: [docs[0]!.title], values: { missing: missing[0]!, days: calendar.length },
        // One missing day in several files together belongs to none of them by itself.
        sure: docs.length === 1, quotes: quotes(around, family, 2) }), days: missing });
    }
  }
  for (const { at, type, distinct, filled, label } of family.columns) {
    if (type !== 'code' && type !== 'number') continue;
    const codes = (yield* mapped(rows, (row) => { const match = /^(.*?)(\d{1,9})$/.exec((row.cells[at] ?? '').slice(0, 80)); return match ? [{ row, start: match[1]!, n: Number(match[2]), width: match[2]!.length, text: row.cells[at]! }] : []; })).flat();
    for (const own of (yield* grouped(codes, ({ start }) => start)).values()) {
      yield;
      const numbers = unique(own.map(({ n }) => n)).sort((a, b) => a - b);
      if (numbers.length < 8 || own.length < numbers.length || own.length > numbers.length * 1.2) continue;
      const there = new Set(numbers);
      const lost = Array.from({ length: Math.min(20_000, numbers.at(-1)! - numbers[0]! + 1) }, (_, step) => numbers[0]! + step).filter((n) => !there.has(n));
      if (lost.length && lost.length <= Math.max(1, numbers.length * 0.05)) {
        const name = (n: number) => `${own[0]!.start}${String(n).padStart(own[0]!.width, '0')}`;
        const next = numbers.find((n) => n > lost[0]!)!;
        const beside = own.filter(({ n }) => n === lost[0]! - 1 || n === next);
        found.push(base(beside.map(({ row }) => row), { kind: 'gap', score: 4 + Math.log(numbers.length / lost.length), who: [name(lost[0]!)], what: label, values: { code: name(lost[0]!), before: name(lost[0]! - 1), after: name(next) }, quotes: quotes(beside.map(({ row }) => row), family, 2) }));
      }
      // A number that should be there once.
      if (type === 'code' && distinct >= filled * 0.9 && own.length > numbers.length) for (const twice of (yield* grouped(own, ({ n }) => n)).values()) {
        if (twice.length < 2 || new Set(twice.map(({ row }) => row.line)).size < 2) continue;
        found.push(base(twice.map(({ row }) => row), { kind: 'twice', score: 5 + Math.log(numbers.length), who: [twice[0]!.text], what: label, values: { times: twice.length, ...aboutOf(family, twice.map(({ row }) => row), twice[0]!.text), ...fileOf(twice.map(({ row }) => row)),
          ...(twice.length === 2 && twice[0]!.row.doc !== twice[1]!.row.doc && docs[0]!.file && { one: twice[0]!.row.doc.title, two: twice[1]!.row.doc.title }) }, quotes: quotes(twice.map(({ row }) => row), family) }));
      }
    }
  }
  return found;
}

/** A cell left open in a column that is nearly always filled. */
export const empties = (family: Family, latest: string) => atOnce(leftOpen(family, latest));
export function* leftOpen(family: Family, latest: string): Steps<Finding[]> {
  if (family.wide || family.rows.length < 6 || family.key.startsWith('dataset|')) return [];
  const found: Finding[] = [];
  for (const column of family.columns) { yield; found.push(...openIn(family, column, latest)); }
  return found;
}
function openIn(family: Family, { at, label, filled }: Column, latest: string): Finding[] {
  const open = family.rows.filter(({ cells, day, last }) => !last && !cells[at] && cells.filter(Boolean).length >= cells.length * 0.6 && (!day || day <= latest));
  if (!label || !nameable(label) || filled < family.rows.length * 0.6 || !open.length || open.length > family.rows.length * 0.25 || open.some(({ doc }) => doc.cut)) return [];
  const named = open.flatMap((row) => { const who = subject(family, row); return who ? [{ who, row }] : []; });
  if (!named.length) return [];
  return [base(named.map(({ row }) => row), { kind: 'empty', score: 3 + Math.log(family.rows.length / open.length), who: unique(named.map(({ who }) => who)).slice(0, 6), what: label, values: { open: named.length, filled, ...(named.length === 1 && aboutOf(family, [named[0]!.row], named[0]!.who)), ...fileOf(named.map(({ row }) => row)) }, quotes: quotes(named.map(({ row }) => row), family) })];
}

/** What several names have in common in other tables, such as one bus, one room or one supplier. */
interface Shared { what: string; value: string; rows: Row[]; score: number }
export function* common({ families }: Corpus, finding: Finding): Steps<Shared | undefined> {
  const names = new Set(finding.who.map(keyOf));
  if (names.size < 3) return undefined;
  let best: Shared | undefined;
  for (const family of families) {
    // Another column of the same files only says the same again.
    if (family.docs.every(({ id }) => finding.records.includes(id))) continue;
    for (const { at } of naming(family)) {
      const people = yield* grouped(family.rows.filter(({ cells }) => cells[at]), ({ cells }) => keyOf(cells[at]!));
      const own = [...people.keys()].filter((name) => names.has(name));
      if (own.length < Math.max(3, names.size * 0.6) || own.length === people.size) continue;
      for (const { at: other, label, distinct, type } of family.columns) {
        if (other === at || !label || distinct < 2 || distinct > people.size * (type === 'number' ? 0.3 : 0.7) || type === 'day' || type === 'time') continue;
        yield;
        const holds = yield* grouped([...people].flatMap(([name, rows]) => unique(rows.map(({ cells }) => cells[other] ?? '').filter(Boolean)).map((value) => ({ name, value }))), ({ value }) => keyOf(value));
        for (const with_ of holds.values()) {
          const hits = with_.filter(({ name }) => names.has(name)).length;
          // What the finding says already explains nothing.
          if (hits < own.length * 0.8 || !nameable(with_[0]!.value) || keyOf(with_[0]!.value) === keyOf(String(finding.values.state ?? ''))) continue;
          const score = -Math.log(drawn(people.size, with_.length, own.length, hits) * family.columns.length * holds.size);
          const value = with_[0]!.value;
          if (score > (best?.score ?? 2)) best = { what: label, value, score, rows: own.flatMap((name) => people.get(name)!.filter(({ cells }) => keyOf(cells[other] ?? '') === keyOf(value)).slice(0, 1)) };
        }
      }
    }
  }
  return best;
}

const formOf = (cell: string) => keyOf(cell).replace(/\d+/g, '0').replace(/\p{L}+/gu, 'a');
/** One thing with two values: the same name or code, the same column, another value in another file. */
export const conflicts = (corpus: Corpus) => atOnce(disagreeing(corpus));
export function* disagreeing({ families }: Corpus): Steps<Finding[]> {
  const known = new Map<string, { who: string; what: string; cell: string; type: Column['type']; row: Row; family: Family }[]>();
  const add = function* (family: Family, id: Column): Steps<void> {
    if (family.rows.length > 4_000) return;
    for (const column of family.columns) {
      if (column.at === id.at || !column.label || column.type === 'text') continue;
      for (const row of family.rows) {
        yield;
        const [who, cell] = [row.cells[id.at], row.cells[column.at]];
        if (!who || !cell || !nameable(who) || !nameable(cell)) continue;
        const key = `${keyOf(who)}\n${keyOf(column.label)}`;
        (known.get(key) ?? known.set(key, []).get(key)!).push({ who, what: column.label, cell, type: column.type, row, family });
      }
    }
  };
  for (const family of families) for (const column of naming(family)) {
    // Only a column that names each row of a file once can say that two rows are about the same thing.
    const once = [...(yield* grouped(family.rows, ({ doc }) => doc)).values()].every((rows) => new Set(rows.map(({ cells }) => keyOf(cells[column.at] ?? ''))).size >= rows.length * 0.9);
    if (once) yield* add(family, column);
  }
  const plain = (cell: string) => numberText(cell)?.replace(/[.,]/g, '').replace(/^0+/, '') ?? keyOf(cell);
  const columns = new Map<string, { same: number; other: number }>();
  const pairs = (yield* mapped([...known.values()], (entries) => {
    const docs = new Map(entries.map((entry) => [entry.row.doc.id, entry]));
    if (docs.size < 2 || docs.size > 6) return [];
    const first = [...docs.values()][0]!;
    const second = [...docs.values()].find((entry) => plain(entry.cell) !== plain(first.cell));
    // A day in one file and a name in the other are two things under one word.
    if (second && (second.type !== first.type || (/\d/.test(first.cell + second.cell) && first.type !== 'number' && formOf(first.cell) !== formOf(second.cell)))) return [];
    const count = columns.get(keyOf(first.what)) ?? { same: 0, other: 0 };
    columns.set(keyOf(first.what), count);
    if (second) count.other += 1; else count.same += 1;
    return second ? [{ first, second }] : [];
  })).flat();
  return pairs.flatMap(({ first, second }) => {
    const { same, other } = columns.get(keyOf(first.what))!;
    // A column that differs for most of them is one that changes, such as a score of each week.
    if (same < 3 || other > same * 0.3) return [];
    return [base([first.row, second.row], { kind: 'conflict', score: 5 + Math.log(same / other), who: [first.who], what: first.what,
      values: { one: first.cell, two: second.cell, oneFile: first.row.doc.title, twoFile: second.row.doc.title, ...aboutOf(first.family, [first.row], first.who) }, quotes: [...quotes([first.row], first.family), ...quotes([second.row], second.family)],
      // The same list of another month may be right in both.
      sure: first.family !== second.family })];
  });
}
