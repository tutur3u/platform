import { bubbleRadius, drawnRadius, linkLine, project } from './graph-camera';
import { isBright, type Scene } from './graph-draw';
import { holdsWords } from './word-memory';
import { type GraphLayout, type PlacedGroup, type PlacedNode, SPACING } from './graph-layout';

export type Measure = (font: string, text: string) => number;
type Rect = [left: number, top: number, right: number, bottom: number];
type Point = { x: number; y: number };

/** A name with its place, in pixels of the view. */
export interface Name {
  /** The record it names, or undefined for the area of unlinked records. */
  id?: string;
  lines: string[];
  /** The whole title is there. */
  full: boolean;
  /** The middle of the text. */
  x: number;
  y: number;
  rect: Rect;
  font: string;
  /** Steps back behind what is highlighted. */
  faint: boolean;
  /** From 0 to 1: the names of points fade in while someone zooms. */
  strength: number;
  /** The point it belongs to, when it stands too far away to tell. */
  from?: Point;
  /** The lines start at the left instead of sharing a middle. */
  left?: boolean;
}

/** The height of a line, from a font such as "600 12px". */
export const lineHeight = (font: string) => Math.round(Number.parseFloat(font.slice(4)) * 1.24);
export const PAD = 4;
/** With more highlighted records in view than this, only the best connected are named until someone zooms in. */
const FEW = 30;
/** How much of the view one of those names gets, in square pixels, and the least and most of them. */
const ROOM = 36_000;
/** Links whose words are written on the line. */
const MOST_WORDS = 16;

/** Splits a text over at most this many lines, or undefined when it does not fit. Two lines come out about as long. */
export function wrap(width: (text: string) => number, text: string, most: number, lines: number): string[] | undefined {
  if (width(text) <= most) return [text];
  if (lines < 2) return undefined;
  const words = text.split(/\s+/).filter(Boolean);
  if (lines === 2) {
    let best: string[] | undefined;
    let least = most;
    for (let at = 1; at < words.length; at++) {
      const pair = [words.slice(0, at).join(' '), words.slice(at).join(' ')];
      const longest = Math.max(...pair.map(width));
      if (longest <= least) { least = longest; best = pair; }
    }
    return best;
  }
  const found: string[] = [];
  let line = '';
  for (const word of words) {
    const next = line ? `${line} ${word}` : word;
    if (width(next) <= most) { line = next; continue; }
    if (!line || width(word) > most || found.length + 1 >= lines) return undefined;
    found.push(line);
    line = word;
  }
  return [...found, line];
}

/**
 * Makes a title fit. When cutting its end would leave it looking like another title, the shared middle goes instead,
 * so "Kế hoạch … Đà Nẵng" and "Kế hoạch … Cần Thơ" stay apart. `differs` is where it stops being like any other.
 */
export function fitTitle(width: (text: string) => number, text: string, differs: number, most: number, lines: number): { lines: string[]; full: boolean } | undefined {
  const whole = wrap(width, text, most, lines);
  if (whole) return { lines: whole, full: true };
  /** The longest start of a text that fits with something before it, as its length. */
  const longest = (letters: string, build: (part: string) => string) => {
    let low = 0;
    let high = letters.length;
    while (low < high) {
      const middle = Math.ceil((low + high) / 2);
      if (wrap(width, build(letters.slice(0, middle)), most, lines)) low = middle; else high = middle - 1;
    }
    return low;
  };
  const cut = (part: string) => `${part.trimEnd()}…`;
  const end = longest(text, cut);
  const rest = text.slice(differs);
  // Two words when the first is short, since "Dự" alone says less than "Dự án".
  const first = /^(\S{1,3}\s\S+|\S+)/.exec(text)?.[0] ?? '';
  if (differs > first.length && end < Math.min(text.length - 1, differs + 3)) {
    const middle = (part: string) => `${first} … ${part}`;
    if (wrap(width, middle(rest), most, lines)) {
      // Whole words before the difference come back while there is room.
      let tail = rest;
      for (let at = differs; at > first.length + 1;) {
        at = text.lastIndexOf(' ', at - 2) + 1;
        if (at <= first.length + 1 || !wrap(width, middle(text.slice(at)), most, lines)) break;
        tail = text.slice(at);
      }
      if (tail.length < 4) {
        // "Dự án … 2" could be any of several, so it needs more of its start: "Dự án cải tạo… 2".
        const both = (part: string) => `${part.trimEnd()}… ${tail}`;
        const kept = longest(text.slice(0, differs), both);
        return kept < first.length + 4 ? undefined : { lines: wrap(width, both(text.slice(0, kept)), most, lines)!, full: false };
      }
      return { lines: wrap(width, middle(tail), most, lines)!, full: false };
    }
    const kept = longest(rest, (part) => middle(cut(part)));
    if (kept >= 3) return { lines: wrap(width, middle(cut(rest.slice(0, kept))), most, lines)!, full: false };
  }
  return end >= 3 ? { lines: wrap(width, cut(text.slice(0, end)), most, lines)!, full: false } : undefined;
}

/** For every title, where its first word starts that sets it apart from all the others. */
export function titleDifferences(titles: Iterable<string>): Map<string, number> {
  const sorted = [...new Set(titles)].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const shared = (a: string, b = '') => {
    let at = 0;
    while (at < a.length && at < b.length && a[at] === b[at]) at++;
    return at;
  };
  return new Map(sorted.map((title, index) => {
    const same = Math.max(shared(title, sorted[index - 1]), shared(title, sorted[index + 1]));
    // A title that another one goes on from is told apart by its end.
    return [title, title.lastIndexOf(' ', (same >= title.length ? title.length : same) - 1) + 1];
  }));
}

/** Steps away from a point, the closest first. */
const NEARBY = Array.from({ length: 45 * 45 }, (_, index) => [(index % 45 - 22) * 24, (Math.floor(index / 45) - 22) * 17] as const)
  .sort((a, b) => Math.hypot(...a) - Math.hypot(...b));

const differences = new WeakMap<GraphLayout['nodes'], Map<string, number>>();
const fitted = holdsWords(new Map<string, ReturnType<typeof fitTitle> | null>());

/**
 * Decides which names are written and where, so none covers another. Highlighted records choose first and get
 * their whole title; the names of groups come next; the rest uses what is free.
 */
export function placeNames(measure: Measure, scene: Scene): Name[] {
  const { layout, near, camera, size, collapsed, loose, matches, focus, selected, parts, active, reserved, untitled, hideLoose, groupName } = scene;
  const node = active?.kind === 'node' && !collapsed ? active.node : undefined;
  const around = node && near.get(node.id);
  const names: Name[] = [];
  const taken: Rect[] = [...reserved];
  const discs: (Point & { r: number; group: PlacedGroup })[] = [];
  let apart = differences.get(layout.nodes);
  if (!apart) differences.set(layout.nodes, apart = titleDifferences(layout.nodes.map((item) => item.title.trim())));

  const at = (point: Point) => project(camera, size, point);
  const inView = ({ x, y }: Point, r = 0) => x > -r && y > -r && x < size.width + r && y < size.height + r;
  const hits = (a: Rect, b: Rect) => a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1];
  // The names of groups stay off the sheet of unlinked records, which has its own.
  const corner = layout.loose && !hideLoose ? at(layout.loose) : undefined;
  const sheet: Rect | undefined = corner && [corner.x, corner.y, corner.x + layout.loose!.width * camera.scale, corner.y + layout.loose!.height * camera.scale];
  const free = (rect: Rect, own?: PlacedGroup, over?: boolean) => !(own && sheet && hits(rect, sheet)) && rect[0] >= 2 && rect[2] <= size.width - 2 && rect[1] >= 1 && rect[3] <= size.height - 1
    && !taken.some((other) => hits(rect, other)) && (over || !discs.some(({ x, y, r, group }) => group !== own
      && Math.hypot(Math.max(rect[0] - x, 0, x - rect[2]), Math.max(rect[1] - y, 0, y - rect[3])) < r));
  const title = (item: PlacedNode) => item.title.trim() || untitled;
  const fit = (text: string, font: string, most: number, lines: number) => {
    const key = `${font}\u0000${Math.round(most)}\u0000${lines}\u0000${text}`;
    let found = fitted.get(key);
    if (found === undefined) {
      if (fitted.size > 12_000) fitted.clear();
      fitted.set(key, found = fitTitle((part) => measure(font, part), text, apart.get(text) ?? 0, Math.round(most), lines) ?? null);
    }
    return found ?? undefined;
  };
  type Text = NonNullable<ReturnType<typeof fit>>;
  const sized = ({ lines }: Text, font: string) => ({ half: Math.max(...lines.map((line) => measure(font, line))) / 2 + PAD, high: lines.length * lineHeight(font) / 2 + (collapsed ? 0.5 : 2) });
  const put = (text: Text, font: string, x: number, y: number, more: { id?: string; faint?: boolean; from?: Point; own?: PlacedGroup; over?: boolean; strength?: number; left?: boolean }) => {
    const { half, high } = sized(text, font);
    // A name near a side slides back into view.
    const middle = Math.max(half + 3, Math.min(size.width - half - 3, x));
    const rect: Rect = [middle - half, y - high, middle + half, y + high];
    if (Math.abs(middle - x) > half + 20 || !free(rect, more.own, more.over)) return false;
    taken.push(rect);
    names.push({ ...text, id: more.id, x: middle, y, rect, font, faint: Boolean(more.faint), strength: more.strength ?? 1, from: more.from, left: more.left });
    return true;
  };

  /** Beside its point if it can, else further out with a line to it. */
  const nameRecord = (item: PlacedNode, { font, widths, lines, far, center, faint, strength }: { font: string; widths: number[]; lines: number; far?: boolean; center?: Point; faint?: boolean; strength?: number }) => {
    const point = at(item);
    if (!inView(point)) return false;
    const r = drawnRadius(item, camera) * 1.3;
    const texts = widths.flatMap((most) => fit(title(item), font, most, lines) ?? []).sort((a, b) => Number(b.full) - Number(a.full));
    for (const text of texts) {
      const { half, high } = sized(text, font);
      const spots: [number, number][] = [[0, r + high + 1], [0, -r - high - 1], [r + half + 1, 0], [-r - half - 1, 0]];
      if (far) spots.push([half * 0.8, r + high], [-half * 0.8, r + high], [half * 0.8, -r - high], [-half * 0.8, -r - high]);
      for (const [dx, dy] of spots) if (put(text, font, point.x + dx, point.y + dy, { id: item.id, faint, strength, over: true })) return true;
    }
    if (!far) return false;
    const outward = center ? Math.atan2(point.y - center.y, point.x - center.x) : Math.PI / 2;
    for (const gap of [18, 40, 70, 110]) for (const text of texts) {
      const { half, high } = sized(text, font);
      for (const turn of [0, 0.4, -0.4, 0.9, -0.9]) {
        const [cos, sin] = [Math.cos(outward + turn), Math.sin(outward + turn)];
        // The text starts at this distance, whichever way it lies.
        const out = r + gap + Math.min(half / Math.max(0.01, Math.abs(cos)), high / Math.max(0.01, Math.abs(sin)));
        const spot = { x: point.x + cos * out, y: point.y + sin * out };
        if (spot.x - half < 3 || spot.x + half > size.width - 3) continue;
        if (put(text, font, spot.x, spot.y, { id: item.id, over: true, from: point })) return true;
      }
    }
    // In a crowd, whatever free place is closest.
    const least = fit(title(item), font, 110, 2) ?? texts.at(-1);
    if (least) for (const [dx, dy] of NEARBY) if (put(least, font, point.x + dx, point.y + dy, { id: item.id, over: true, from: point })) return true;
    return false;
  };

  const spread = camera.scale * SPACING;
  const close = !collapsed && spread >= 34;
  const listed = matches && matches.size <= 60 && !node && !focus ? matches : undefined;
  const bright = (item: PlacedNode) => node ? item === node || Boolean(around?.has(item.id)) : Boolean(focus?.has(item.id) || listed?.has(item.id) || item.id === selected || parts?.has(item.id));
  const highlighted = collapsed ? [] : layout.nodes.filter(bright);
  // Names keep off the points that matter: the highlighted ones, or all of them once they are far apart.
  // The middle of a group always counts, since it may be all there is of the group.
  const middles = layout.groups.flatMap((group) => group.box || highlighted.includes(group.anchor) ? [] : [group.anchor]);
  if (!collapsed) for (const item of close ? layout.nodes : [...highlighted, ...middles]) {
    const { x, y } = at(item);
    const r = drawnRadius(item, camera);
    if (inView({ x, y }, r)) taken.push([x - r, y - r, x + r, y + r]);
  }
  const radius = (group: PlacedGroup) => collapsed ? bubbleRadius(group, camera) : group.r * camera.scale;
  // Names of groups go in the gaps between groups first.
  if (!close) for (const group of layout.groups) if (!group.box || collapsed) {
    const { x, y } = at(group);
    const r = radius(group) * (collapsed ? 1 : 0.9);
    if (inView({ x, y }, r)) discs.push({ group, x, y, r });
  }

  const small = layout.groups.length > 40 || camera.scale < 0.6;
  /** With few groups there is room between them for whole names. */
  const roomy = layout.groups.length <= 16;
  const quiet = highlighted.length > 0 && Boolean(node || focus || listed);
  /** At the top left of the box, and in view for as long as the box is. */
  const nameBox = (group: PlacedGroup, name: string, isLit: boolean) => {
    const box = group.box!;
    const corner = at(box);
    const [width, high] = [box.width * camera.scale, (group.heading ?? 0) * camera.scale];
    const font = isLit && quiet ? '700 12px' : '600 12px';
    // Both spaces hold on to what is beside them, so the count never starts a line.
    const count = `\u00a0·\u00a0${group.members.length}`;
    const [most, rows] = [Math.max(20, width - 14), high >= 31 ? 2 : 1];
    const counted = wrap((part) => measure(font, part), name + count, most, rows);
    const long = counted ? { lines: counted, full: true } : fit(name, font, most, rows)
      // A box always has a name, even one that others start with too.
      ?? fitTitle((part) => measure(font, part), name, 0, most, 1);
    if (!long) return false;
    const last = `${long.lines.at(-1)}${count}`;
    const text = !counted && measure(font, last) <= width - 14 ? { full: long.full, lines: [...long.lines.slice(0, -1), last] } : long;
    const { half, high: tall } = sized(text, font);
    const left = Math.max(corner.x + 6, Math.min(4, corner.x + width - half * 2 - 6));
    const inside = high >= tall * 2 - 4;
    // Further along when a control covers the corner.
    for (let x = left; x === left || x + half * 2 < corner.x + width - 6; x += 40) {
      if (put(text, font, x + half, inside ? corner.y + high / 2 + 4 * camera.scale : corner.y - tall, { id: group.anchor.id, faint: quiet && !isLit, over: true, left: true })) return true;
    }
    return false;
  };
  // Points by the square of the view they are in, so a name only looks at the ones around it.
  let squares: Map<number, (Point & { r: number })[]> | undefined;
  const square = (value: number) => Math.floor(value / 48);
  const onPoints = ([left, top, right, bottom]: Rect) => {
    if (!squares) {
      squares = new Map();
      for (const item of layout.nodes) {
        const point = { ...at(item), r: drawnRadius(item, camera) };
        if (!inView(point, point.r)) continue;
        for (let x = square(point.x - point.r); x <= square(point.x + point.r); x++) for (let y = square(point.y - point.r); y <= square(point.y + point.r); y++) {
          const key = x * 1000 + y;
          const list = squares.get(key);
          if (list) list.push(point); else squares.set(key, [point]);
        }
      }
    }
    for (let x = square(left); x <= square(right); x++) for (let y = square(top); y <= square(bottom); y++) {
      if (squares.get(x * 1000 + y)?.some((point) => point.x + point.r > left && point.x - point.r < right && point.y + point.r > top && point.y - point.r < bottom)) return true;
    }
    return false;
  };
  /** Where a name would lie, once it has slid into view. */
  const placeOf = (item: Text, font: string, x: number, y: number): Rect => {
    const { half, high } = sized(item, font);
    const middle = Math.max(half + 3, Math.min(size.width - half - 3, x));
    return [middle - half, y - high, middle + half, y + high];
  };
  const nameGroup = (group: PlacedGroup, isLit: boolean) => {
    const { x, y } = at(group);
    const r = radius(group);
    if (!inView({ x, y }, r)) return true;
    const font = isLit && quiet ? '700 13px' : collapsed && r < 40 ? '600 10.5px' : small && !close ? '600 11.5px' : '600 13px';
    const text = groupName(group);
    if (group.box && !collapsed) return nameBox(group, text, isLit);
    const wide = Math.max(90, Math.min(250, Math.round(r / 5) * 10 + 20));
    const more = { id: group.anchor.id, faint: quiet && !isLit, own: group };
    const spots = (item: Text) => {
      const { high } = sized(item, font);
      return { over: y - r - high, under: y + r + high, inTop: Math.max(high + 4, y - r + high + 4), inBottom: Math.min(size.height - high - 4, y + r - high - 4), high };
    };
    // The layout keeps a strip above each circle for its name. Names that stay in theirs leave the others room.
    if (group.half && group.name && !close && !(isLit && quiet)) {
      const [most, rows] = [group.half * camera.scale * 2 - PAD * 2, group.name * camera.scale >= lineHeight(font) * 2 ? 2 : 1];
      // A group always has a name here, even one that others start with too.
      const strip = fit(text, font, most, rows) ?? fitTitle((part) => measure(font, part), text, 0, most, rows);
      if (strip && put(strip, font, x, spots(strip).over, more)) return true;
    }
    const texts = isLit && quiet ? [fit(text, font, Math.max(wide, 180), 2), fit(text, font, 230, 4), fit(text, font, wide, 2)] 
      : collapsed ? [[130, 2], [90, 2], [64, 2], [100, 1], [76, 1], [60, 1]].map(([most, lines]) => fit(text, font, Math.max(most!, r * 1.8), lines!)) : [...(roomy ? [fit(text, font, 230, 2), fit(text, font, 170, 3)].filter((item) => item?.full) : []), fit(text, font, Math.max(wide, 150), 2), fit(text, font, wide, 2), fit(text, font, 90, 2)];
    const tries = texts.filter((item) => item !== undefined);
    if (isLit && quiet) {
      // A highlighted title stays whole, further away if it must.
      const whole = tries.filter((item) => item.full);
      for (const item of whole) {
        const { over, under, high } = spots(item);
        for (const spot of [over, under, y + drawnRadius(group.anchor, camera) * 1.3 + high]) if (put(item, font, x, spot, { ...more, over: true })) return true;
      }
      for (const item of whole) for (const [dx, dy] of NEARBY) {
        if (Math.hypot(dx, dy) > 260) break;
        if (put(item, font, x + dx, y + dy, { ...more, over: true, from: { x, y } })) return true;
      }
    }
    for (const item of tries) {
      const { over, under } = spots(item);
      // A whole name may stand a little to the side.
      for (const aside of roomy && item.full ? [0, -0.35, 0.35, -0.7, 0.7] : [0]) {
        for (const spot of [over, under]) if ((collapsed || !onPoints(placeOf(item, font, x + aside * r, spot))) && put(item, font, x + aside * r, spot, more)) return true;
      }
    }
    // A bubble shows its count, which a name must not cover; the rest of the names come with the next zoom.
    if (collapsed) return false;
    // A name covers no record. It may lie in a hole of its circle, or wait for the next zoom.
    const covers = isLit && quiet ? () => false : onPoints;
    for (const item of tries) {
      const { over, under, inTop, inBottom, high } = spots(item);
      const anchor = at(group.anchor);
      for (const spot of [over, under, inTop, inBottom, anchor.y + drawnRadius(group.anchor, camera) * 1.3 + high]) {
        if (!covers(placeOf(item, font, x, spot)) && put(item, font, x, spot, { ...more, over: true })) return true;
      }
    }
    if (isLit && quiet) for (const item of tries.slice(-1)) for (const [dx, dy] of NEARBY) if (Math.hypot(dx, dy) < r + 40 && put(item, font, x + dx, y + dy, { ...more, over: true })) return true;
    return false;
  };

  // A circle is named after its anchor; in a box the anchor has a name of its own.
  const anchors = new Set(layout.groups.flatMap((group) => group.box ? [] : [group.anchor]));
  const named = (item: PlacedNode) => anchors.has(item);
  const ranked = [...layout.groups].sort((a, b) => b.members.length - a.members.length);
  if (highlighted.length) {
    const main = node ?? highlighted.find((item) => item.id === selected);
    const center = main && at(main);
    // The details beside the highlighted record already have its title.
    if (main && !node) nameRecord(main, { font: '700 13px', widths: [240, 180], lines: 4, far: true });
    const written = new Set(names.map((name) => name.id));
    for (const group of ranked) if (bright(group.anchor) && (group.box || !written.has(group.anchor.id))) nameGroup(group, true);
    // From the outside in, so the names of the inner ones go around the outer ones.
    const home = main && layout.groupOf.get(main.id);
    const seen = highlighted.filter((item) => item !== main && !anchors.has(item) && inView(at(item)));
    const most = close || seen.length <= FEW ? Infinity : Math.max(8, Math.min(24, Math.round(size.width * size.height / ROOM)) - names.length);
    const elsewhere = seen.filter((item) => home && layout.groupOf.get(item.id) !== home).sort((a, b) => b.degree - a.degree).slice(0, most);
    const others = [...elsewhere, ...seen.filter((item) => !home || layout.groupOf.get(item.id) === home).sort((a, b) => b.degree - a.degree).slice(0, most)];
    const reach = (item: PlacedNode) => main ? (item.x - main.x) ** 2 + (item.y - main.y) ** 2 : item.degree;
    others.sort((a, b) => reach(b) - reach(a));
    for (const item of others) nameRecord(item, { font: '500 12px', widths: [180, 120], lines: 2, far: true, center });
  }
  // What a highlighted link says, on the line itself while the lines are few.
  if (!collapsed && (node || focus)) {
    const links = layout.edges.filter((edge) => edge.words && isBright(edge, focus, node));
    if (links.length <= MOST_WORDS) for (const edge of links) {
      const { middle, length } = linkLine(layout, camera, size, edge);
      const font = '500 10.5px';
      const text = fit(edge.words!, font, 110, 1);
      if (text && inView(middle) && length > sized(text, font).half * 2 + 30) put(text, font, middle.x, middle.y, { over: true, faint: true });
    }
  }
  if (layout.loose && !hideLoose) {
    const corner = at(layout.loose);
    const width = layout.loose.width * camera.scale;
    const font = '600 12px';
    const text = { lines: [`${loose} · ${layout.loose.members.length}`], full: true };
    const x = corner.x + width / 2;
    const heading = (layout.loose.heading + 12) * camera.scale;
    const high = layout.loose.height * camera.scale;
    // Inside its sheet when it fits, else above or below it. A small sheet between groups takes it on two lines.
    const small = '600 10.5px';
    const pair = wrap((part) => measure(small, part), text.lines[0]!, width - 2, 2);
    if (!(measure(font, text.lines[0]!) <= width - 6 && put(text, font, x, corner.y + heading / 2, { over: true, faint: quiet }))
      && !put(text, font, x, corner.y - 11, { faint: quiet }) && !put(text, font, x, corner.y + high + 11, { faint: quiet })
      && pair && pair.length * lineHeight(small) <= heading) put({ lines: pair, full: true }, small, x, corner.y + heading / 2, { over: true, faint: quiet });
  }
  for (const group of ranked) if (!highlighted.length || !bright(group.anchor)) nameGroup(group, false);
  // Every name has its place by now, so the ones that were cut take what is still free around them.
  if (!quiet && !close && !collapsed) for (const group of ranked) {
    const name = group.half ? names.find((item) => item.id === group.anchor.id) : undefined;
    if (!name || name.full) continue;
    const { x, y } = at(group);
    const r = radius(group);
    const [spot, room] = [taken.indexOf(name.rect), names.indexOf(name)];
    taken.splice(spot, 1);
    names.splice(room, 1);
    const whole = [fit(groupName(group), name.font, 240, 2), fit(groupName(group), name.font, 180, 3)].filter((item) => item?.full);
    const done = whole.some((item) => [0, -0.35, 0.35, -0.7, 0.7].some((aside) => {
      const { high } = sized(item!, name.font);
      return [y - r - high, y + r + high].some((middle) => !onPoints(placeOf(item!, name.font, x + aside * r, middle)) && put(item!, name.font, x + aside * r, middle, { id: group.anchor.id, own: group }));
    }));
    if (!done) { taken.push(name.rect); names.push(name); }
  }
  // Closer in, there is room for the names of the points as well.
  if (close) {
    const most = Math.max(60, Math.round(SPACING * camera.scale * 0.17) * 10);
    layout.nodes.filter((item) => inView(at(item)) && !named(item) && !bright(item) && !(hideLoose && !layout.groupOf.has(item.id))).sort((a, b) => b.degree - a.degree).slice(0, 220)
      .forEach((item) => nameRecord(item, { font: '400 11.5px', widths: [most], lines: 2, faint: quiet, strength: Math.max(0.3, Math.min(1, (spread - 28) / 16)) }));
  }
  return names;
}
