import { type Xml, within } from './word-xml';

/** How one level of a list is written. `format` is undefined when the file wants a kind of number that is not known here. */
interface Level { start: number | null; format?: string; text?: string; style?: string; plain: boolean; again?: number }
/** `family`: lists of one family count on together, unless `starts` says where this one begins. `own`: it changes or borrows levels. */
interface List { family: string; levels: (Level | undefined)[]; starts: (number | undefined)[]; own: boolean }
interface Style { based?: string; num?: string; level?: string; hidden?: boolean }
/** An item of a list. `mark` is its number as Word writes it, null when that is not certain, and missing for a dot. */
export interface WordItem { depth: number; mark?: string | null }
/** What the reader of a file asks. mammoth has a place for the number of a list, and there this puts one name for each item. */
export interface WordItems { find(num: string): { isOrdered: boolean; level: string; item: WordItem } | null; see(part: Xml, make: (name: string, attributes?: Record<string, string>, children?: Xml[]) => Xml): void }

const LEVELS = 9;
const KNOWN = new Set(['decimal', 'decimalZero', 'lowerLetter', 'upperLetter', 'lowerRoman', 'upperRoman', 'none', 'bullet']);
const whole = (value: string | undefined, otherwise: number) => { const number = Number(value); return value !== undefined && Number.isInteger(number) && number >= 0 && number < 1e6 ? number : otherwise; };
const valueOf = (node: Xml, name: string) => node.first(name)?.attributes['w:val'];
const on = (node: Xml, name: string) => { const found = node.first(name); return !!found && !/^(?:0|false|off)$/.test(found.attributes['w:val'] ?? ''); };
const named = (node: Xml, name: string) => node.children.filter((child) => child.name === name);

function levelOf(node: Xml): Level {
  const format = valueOf(node, 'w:numFmt') ?? 'decimal';
  return {
    start: node.first('w:start') ? whole(valueOf(node, 'w:start'), 0) : null, text: valueOf(node, 'w:lvlText'), style: valueOf(node, 'w:pStyle'), plain: on(node, 'w:isLgl'),
    // Newer kinds of numbers stand beside an older one, for programs that do not know them. Word shows the newer.
    format: node.first('mc:AlternateContent') || !KNOWN.has(format) ? undefined : format,
    again: node.first('w:lvlRestart') && whole(valueOf(node, 'w:lvlRestart'), 0),
  };
}

function levelsOf(node: Xml) {
  const levels: List['levels'] = [];
  for (const level of named(node, 'w:lvl')) {
    const at = whole(level.attributes['w:ilvl'], 0);
    if (at < LEVELS) levels[at] = levelOf(level);
  }
  return levels;
}

function listsOf(root: Xml, linked: (style: string) => string | undefined) {
  const families = new Map(named(root, 'w:abstractNum').map((node) => [node.attributes['w:abstractNumId'] ?? '', node]));
  const nums = new Map(named(root, 'w:num').map((node) => [node.attributes['w:numId'] ?? '', node]));
  /** A list can borrow the levels of a style, which names another list. */
  const familyOf = (num: string, seen: string[] = []): string | undefined => {
    const family = nums.has(num) ? valueOf(nums.get(num)!, 'w:abstractNumId') : undefined;
    const style = family === undefined ? undefined : valueOf(families.get(family) ?? root, 'w:numStyleLink');
    if (style === undefined) return family;
    const next = linked(style);
    return next === undefined || seen.includes(next) ? undefined : familyOf(next, [...seen, num]);
  };
  const lists = new Map<string, List>();
  for (const [num, node] of nums) {
    const family = familyOf(num);
    if (family === undefined || !families.has(family)) continue;
    const levels = levelsOf(families.get(family)!);
    const starts: List['starts'] = [];
    let own = family !== valueOf(node, 'w:abstractNumId');
    for (const change of named(node, 'w:lvlOverride')) {
      const at = whole(change.attributes['w:ilvl'], 0);
      if (at >= LEVELS) continue;
      const [start, level] = [valueOf(change, 'w:startOverride'), change.first('w:lvl')];
      if (start !== undefined) starts[at] = whole(start, 0);
      if (level) { levels[at] = levelOf(level); own = true; }
    }
    lists.set(num, { family, levels, starts, own });
  }
  return lists;
}

const ROMAN: [number, string][] = [[1000, 'm'], [900, 'cm'], [500, 'd'], [400, 'cd'], [100, 'c'], [90, 'xc'], [50, 'l'], [40, 'xl'], [10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i']];
/** Null for a number that this kind of writing does not have, or that programs write in different ways. */
function written(number: number, format: string): string | null {
  const large = format.startsWith('upper') ? (text: string) => text.toUpperCase() : (text: string) => text;
  if (/Letter$/.test(format)) return number > 0 && number <= 260 ? large(String.fromCharCode(97 + (number - 1) % 26).repeat(Math.ceil(number / 26))) : null;
  if (/Roman$/.test(format)) {
    if (number < 1 || number > 3_999) return null;
    let [left, text] = [number, ''];
    for (const [value, letters] of ROMAN) while (left >= value) { text += letters; left -= value; }
    return large(text);
  }
  if (format === 'none') return '';
  return format === 'decimalZero' ? String(number).padStart(2, '0') : String(number);
}

/** Counts the items of all lists of a file as Word does. Text between them changes nothing. A count that is not certain is null, and so is all that follows from it. */
function counter() {
  const families = new Map<string, { now: (number | null | undefined)[]; last?: string; own?: boolean; lost?: boolean }>();
  /** Lists that have an item, and their levels that have one. */
  const begun = new Set<string>();
  const familyOf = (name: string) => { const found = families.get(name) ?? { now: [] }; families.set(name, found); return found; };
  return {
    /** An item whose place in the list is not clear, so what comes after it is not either. */
    lose: ({ family }: List) => { familyOf(family).lost = true; },
    next(num: string, list: List, at: number): string | null {
      const { levels, starts } = list;
      const family = familyOf(list.family);
      const { now } = family;
      if (family.last !== undefined && family.last !== num && (list.own || family.own)) family.lost = true;
      family.last = num;
      family.own ||= list.own;
      if (!begun.has(num)) { begun.add(num); starts.forEach((_, place) => { now[place] = undefined; }); }
      const [before, first] = [now[at], levels[at]?.start ?? null];
      // Where a list begins by itself is certain only for the first time.
      const start = starts[at] === undefined || begun.has(`${num} ${at}`) && starts[at] !== first ? starts[at] === undefined ? first : null : starts[at];
      begun.add(`${num} ${at}`);
      now[at] = before === undefined ? start : before === null ? null : before + 1;
      // Programs do not agree on what stands above an item that comes before the first of its upper level.
      for (let above = 0; above < at; above += 1) if (now[above] === undefined) now[above] = null;
      for (let deeper = at + 1; deeper < LEVELS; deeper += 1) {
        const again = levels[deeper]?.again;
        if (again === undefined || again === deeper) now[deeper] = undefined;
        else if (again && now[deeper] !== undefined) now[deeper] = null;
      }
      const level = levels[at];
      if (family.lost || level?.text === undefined || !level.format) return null;
      let certain = true;
      const text = level.text.replace(/%([1-9])/g, (_, place: string) => {
        const index = Number(place) - 1;
        const format = levels[index]?.format;
        const count = now[index];
        const said = index > at || !format || format === 'bullet' || format === 'none' && index < at || typeof count !== 'number' || level.plain && !/^(?:decimal|(?:lower|upper)(?:Letter|Roman))$/.test(format)
          ? null : written(count, level.plain ? 'decimal' : format);
        certain &&= said !== null;
        return said ?? '';
      }).trim();
      // A sign of a font of its own, such as Wingdings, is another one in every other font.
      return certain && text.length <= 40 && !/[\uE000-\uF8FF]/.test(text) ? text : null;
    },
  };
}

/** Finds the lists of one Word file and gives every item its number, in the order of the file. */
export function wordItems(): WordItems {
  const styles = new Map<string, Style>();
  const linked = new Map<string, string | undefined>();
  let usual: string | undefined;
  let lists = new Map<string, List>();
  const count = counter();
  const items: WordItem[] = [];

  const seeStyles = (part: Xml) => {
    for (const node of named(part, 'w:style')) {
      const id = node.attributes['w:styleId'] ?? '';
      const own = node.firstOrEmpty('w:pPr').firstOrEmpty('w:numPr');
      if (node.attributes['w:type'] === 'numbering') { if (!linked.has(id)) linked.set(id, valueOf(own, 'w:numId')); continue; }
      if (node.attributes['w:type'] !== 'paragraph' || styles.has(id)) continue;
      const look = node.firstOrEmpty('w:rPr');
      styles.set(id, { based: valueOf(node, 'w:basedOn'), num: valueOf(own, 'w:numId'), level: valueOf(own, 'w:ilvl'), hidden: look.first('w:vanish') ? on(look, 'w:vanish') : undefined });
      if (/^(?:1|true|on)$/.test(node.attributes['w:default'] ?? '')) usual ??= id;
    }
  };
  /** What the styles of a paragraph say, from its own to those below: the nearest list, the nearest level, and where they stand. */
  const ofStyle = (id: string | undefined) => {
    const names: string[] = [];
    let num: { value: string; step: number } | undefined;
    let level: typeof num;
    let hidden: boolean | undefined;
    for (let [at, step] = [id, 0]; at !== undefined && step < 50; at = styles.get(at)?.based, step += 1) {
      const style = styles.get(at);
      names.push(at);
      hidden ??= style?.hidden;
      if (style?.num !== undefined) num ??= { value: style.num, step };
      if (style?.level !== undefined) level ??= { value: style.level, step };
    }
    return { names, num, level, hidden };
  };

  /** The level of a paragraph that does not name it itself, or null when programs may not agree on it. */
  const levelBy = ({ levels }: List, { names, num, level }: ReturnType<typeof ofStyle>, direct: boolean) => {
    // A level can name the style that belongs to it.
    const step = names.findIndex((name, place) => (direct || place <= num!.step) && levels.some((one) => one?.style === name));
    const linkedTo = step < 0 ? undefined : levels.findIndex((one) => one?.style === names[step]);
    const said = level && whole(level.value, 0);
    // Only the list is named here, and the level that a style has may be meant for another one.
    if (direct) return said || linkedTo ? null : 0;
    if (level && level.step > num!.step) return said === (linkedTo ?? 0) ? said : null;
    if (said === undefined || linkedTo === undefined || said === linkedTo) return said ?? linkedTo ?? 0;
    return level!.step < step ? said : null;
  };

  /** The list and level of a paragraph. `level` is null when the file says it in a way that is not clear. */
  const placeOf = (paragraph: Xml) => {
    const looks = paragraph.firstOrEmpty('w:pPr');
    const own = looks.firstOrEmpty('w:numPr');
    const style = ofStyle(valueOf(looks, 'w:pStyle') ?? usual);
    const direct = valueOf(own, 'w:numId');
    const num = direct ?? style.num?.value;
    // A list called 0 takes a paragraph out of the list of its style.
    const list = num === undefined || num === '0' ? undefined : lists.get(num);
    if (!list) return;
    const said = valueOf(own, 'w:ilvl');
    const level = said === undefined ? levelBy(list, style, direct !== undefined) : direct === undefined ? null : whole(said, 0);
    const mark = looks.firstOrEmpty('w:rPr');
    const gone = Boolean(mark.first('w:del') || mark.first('w:moveFrom') || (mark.first('w:vanish') ? on(mark, 'w:vanish') : style.hidden));
    return { num: num!, list, level: level !== null && level < LEVELS ? level : null, gone };
  };

  const seeWords = (part: Xml, make: Parameters<WordItems['see']>[1]) => {
    // Lists in notes and boxes are counted in ways of their own.
    const apart = new Set<Xml>();
    const removed = new Set<Xml>();
    if (part.name !== 'w:document') apart.add(part);
    for (const node of within(part)) {
      if (node.name === 'w:txbxContent') apart.add(node);
      const row = node.name === 'w:tr' ? node.firstOrEmpty('w:trPr') : undefined;
      if (row && (row.first('w:del') || on(row, 'w:hidden')) || node.name === 'w:moveFrom') removed.add(node);
      // Of two forms of one thing mammoth reads the older.
      const children = node.name === 'mc:AlternateContent' ? node.children = named(node, 'mc:Fallback').slice(0, 1) : node.children ?? [];
      for (const child of children) { if (apart.has(node)) apart.add(child); if (removed.has(node)) removed.add(child); }
      if (node.name !== 'w:p') continue;
      const place = placeOf(node);
      let looks = node.first('w:pPr');
      if (looks) looks.children = looks.children.filter(({ name }) => name !== 'w:numPr');
      // A comment is not shown.
      if (!place || part.name === 'w:comments') continue;
      if (!looks) node.children = [looks = make('w:pPr'), ...node.children];
      const { num, list, level, gone } = place;
      const dot = level !== null && list.levels[level]?.format === 'bullet';
      const lost = level === null || gone || removed.has(node) || apart.has(node);
      if (lost) count.lose(list);
      const mark = lost ? null : count.next(num, list, level);
      looks.children = [...looks.children, make('w:numPr', {}, [make('w:ilvl', { 'w:val': '0' }), make('w:numId', { 'w:val': String(items.length) })])];
      items.push({ depth: level ?? 0, ...(dot ? {} : { mark }) });
    }
  };

  return {
    find: (num) => { const item = items[Number(num)]; return item ? { isOrdered: item.mark !== undefined, level: String(item.depth), item } : null; },
    see(part, make) {
      if (part.name === 'w:styles') seeStyles(part);
      else if (part.name === 'w:numbering') lists = listsOf(part, (style) => linked.get(style));
      else if (/^w:(?:document|footnotes|endnotes|comments)$/.test(part.name ?? '')) seeWords(part, make);
    },
  };
}

let items: WordItems | undefined;
/** Makes mammoth name the item of every numbered paragraph, instead of only saying that it is one. Only for the process that reads documents. */
export async function keepLists(found: WordItems) {
  items = found;
  const { default: numbering } = await import('mammoth/lib/docx/numbering-xml.js') as { default: { readNumberingXml: (() => unknown) & { kept?: true }; defaultNumbering: object } };
  if (numbering.readNumberingXml.kept) return;
  const own = { findLevel: (num: string) => items!.find(num), findLevelByParagraphStyleId: () => null };
  numbering.readNumberingXml = Object.assign(() => own, { kept: true as const });
  Object.assign(numbering.defaultNumbering, own);
}
