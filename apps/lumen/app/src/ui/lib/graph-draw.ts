import { bubbleRadius, type Camera, drawnRadius, linkLine, project, type Size, type Target } from './graph-camera';
import { type GraphLayout, type PlacedGroup, type PlacedNode } from './graph-layout';
import { collectionMark, LINK_LOOKS, linkTone, SUGGESTED_DASH, TONES, traceShape } from './graph-marks';
import { lineHeight, PAD, placeNames } from './graph-names';
import { holdsWords } from './word-memory';

export interface Ink {
  tones: string[];
  text: string; muted: string; card: string; border: string; ring: string; added: string; removed: string;
  font: string;
}

/** The current theme's colours as plain values, since a canvas cannot read CSS variables. */
export function readInk(element: Element): Ink {
  const style = getComputedStyle(element);
  const read = (name: string) => style.getPropertyValue(name).trim();
  return {
    tones: Array.from({ length: TONES }, (_, index) => read(`--graph-${index + 1}`)),
    text: read('--foreground'), muted: read('--muted-foreground'), card: read('--card'), border: read('--border'),
    ring: read('--ring'), added: read('--success') || read('--green'), removed: read('--destructive'), font: style.fontFamily,
  };
}

export interface Scene {
  layout: GraphLayout;
  /** Every record's direct neighbours. */
  near: Map<string, Set<string>>;
  camera: Camera;
  size: Size;
  collapsed: boolean;
  order: string[];
  active?: Target;
  matches: Set<string> | null;
  /** The records in focus; the rest is faded. */
  focus?: Set<string> | null;
  /** How far the rest is faded, from 0 to 1. */
  fade: number;
  /** The record someone chose, ringed until they let go of it. */
  selected?: string;
  /** What is part of the chosen one, ringed with it. */
  parts?: ReadonlySet<string> | null;
  /** Links a model suggested and nobody has confirmed yet. */
  suggested: { source: PlacedNode; target: PlacedNode }[];
  /** The icon of each collection. */
  glyphs: ReadonlyMap<string, Path2D>;
  /** Leaves out the sheet of unlinked records, when only a corner of it would show. */
  hideLoose?: boolean;
  groupName: (group: PlacedGroup) => string;
  /** What lies over the graph, where no name goes: left, top, right and bottom. */
  reserved: [number, number, number, number][];
  untitled: string;
  /** The name of the area for unlinked records. */
  loose: string;
}

/** From this size on, a point has room for the icon of its type. */
const ICON_FROM = 6.4;
/** Icons come for all points at once, when the smallest linked ones have room; until then only for the middle of a group. */
const ICONS_FROM = 1.35;
/** Suggestions are marked one by one when they are highlighted, or when there are this few. */
const FEW_SUGGESTED = 6;
/** How strongly the links of a hub are drawn until someone points at it or chooses it. */
const HUB_LINK = 0.16;
/** What is not in focus. */
const FAINT = 0.16;

const widths = holdsWords(new Map<string, number>());
function measure(context: CanvasRenderingContext2D, text: string) {
  const key = `${context.font}\u0000${text}`;
  let width = widths.get(key);
  if (width === undefined) {
    if (widths.size > 8_000) widths.clear();
    width = context.measureText(text).width;
    widths.set(key, width);
  }
  return width;
}

export function drawGraph(context: CanvasRenderingContext2D, ink: Ink, scene: Scene) {
  const { layout, near, camera, size, collapsed, order, active, matches, focus, fade, selected, parts, glyphs, hideLoose } = scene;
  const { arriving = 1 } = layout;
  const at = (point: { x: number; y: number }) => project(camera, size, point);
  const visible = ({ x, y }: { x: number; y: number }, room: number) => x > -room && y > -room && x < size.width + room && y < size.height + room;
  context.clearRect(0, 0, size.width, size.height);
  context.lineCap = 'round';
  context.lineJoin = 'round';

  const node = active?.kind === 'node' ? active.node : undefined;
  const around = node && near.get(node.id);
  const lit = (item: PlacedNode) => node ? item === node || Boolean(around?.has(item.id)) : focus ? focus.has(item.id) : !matches || matches.has(item.id);
  const quiet = Boolean(node || matches || focus);
  const dimmed = node || matches ? FAINT : 1 - (1 - FAINT) * fade;

  // The ground under each group, and the area without links.
  if (!collapsed) for (const group of layout.groups) {
    const { x, y } = at(group);
    const r = group.r * camera.scale;
    context.fillStyle = ink.text;
    if (group.box) {
      const corner = at(group.box);
      context.beginPath();
      context.roundRect(corner.x, corner.y, group.box.width * camera.scale, group.box.height * camera.scale, 10);
      context.globalAlpha = 0.03 * arriving;
      context.fill();
      context.globalAlpha = arriving;
      context.strokeStyle = ink.border;
      context.lineWidth = 1;
      context.stroke();
      continue;
    }
    if (!visible({ x, y }, r)) continue;
    context.beginPath();
    context.arc(x, y, r, 0, Math.PI * 2);
    context.globalAlpha = 0.05 * arriving;
    context.fill();
  }
  if (layout.loose && !hideLoose) {
    const { x, y } = at(layout.loose);
    context.beginPath();
    context.roundRect(x, y, layout.loose.width * camera.scale, layout.loose.height * camera.scale, 10);
    context.globalAlpha = (collapsed && active?.kind === 'loose' ? 0.1 : 0.03) * arriving;
    context.fillStyle = ink.text;
    context.fill();
    context.globalAlpha = arriving;
    context.strokeStyle = ink.border;
    context.lineWidth = 1;
    context.stroke();
  }

  if (collapsed) drawBundles(context, ink, scene);
  else {
    drawLinks(context, ink, scene, node);
    if (arriving === 1) drawSuggested(context, ink, scene, node);
  }

  const anchors = new Set(camera.scale < ICONS_FROM ? layout.groups.flatMap((group) => group.title ? [] : [group.anchor]) : []);
  // Points of one collection share a path, so thousands of them stay quick to draw.
  if (collapsed) drawBubbles(context, ink, scene);
  else {
    const paths = new Map<string, { path: Path2D; tone: number; bright: boolean }>();
    const icons: { glyph: Path2D; x: number; y: number; r: number; bright: boolean }[] = [];
    for (const item of layout.nodes) {
      const point = at(item);
      if (!visible(point, 40) || (hideLoose && !layout.groupOf.has(item.id))) continue;
      const bright = lit(item);
      const r = drawnRadius(item, camera);
      const glyph = r >= ICON_FROM && (camera.scale >= ICONS_FROM || anchors.has(item)) ? glyphs.get(item.collectionId) : undefined;
      if (glyph) icons.push({ glyph, ...point, r, bright });
      const { tone, shape } = collectionMark(order, item.collectionId);
      const key = `${tone}${shape}${bright}`;
      let entry = paths.get(key);
      if (!entry) paths.set(key, entry = { path: new Path2D(), tone, bright });
      traceShape(entry.path, shape, point.x, point.y, r);
    }
    for (const { path, tone, bright } of [...paths.values()].sort((a, b) => Number(a.bright) - Number(b.bright))) {
      context.globalAlpha = quiet && !bright ? dimmed : 1;
      context.strokeStyle = ink.card;
      context.lineWidth = camera.scale > 0.6 ? 2 : 1;
      context.stroke(path);
      context.fillStyle = ink.tones[tone - 1]!;
      context.fill(path);
    }
    // The icon says the type in one more way than colour and shape do.
    context.strokeStyle = ink.card;
    for (const { glyph, x, y, r, bright } of icons) {
      const zoom = r * 1.16 / 24;
      context.globalAlpha = quiet && !bright ? dimmed : 1;
      context.save();
      context.translate(x - 12 * zoom, y - 12 * zoom);
      context.scale(zoom, zoom);
      context.lineWidth = Math.max(2.2, 1.1 / zoom);
      context.stroke(glyph);
      context.restore();
    }
    context.globalAlpha = 1;
    const ringed = node ? [node] : matches && matches.size <= 40 ? layout.nodes.filter((item) => matches.has(item.id)) : [];
    const chosen = selected && layout.nodes.find((item) => item.id === selected);
    if (chosen && !ringed.includes(chosen)) ringed.push(chosen);
    if (parts?.size && !node) ringed.push(...layout.nodes.filter((item) => parts.has(item.id) && !ringed.includes(item)));
    for (const item of ringed) {
      const { x, y } = at(item);
      context.beginPath();
      context.arc(x, y, drawnRadius(item, camera) * 1.3 + 4, 0, Math.PI * 2);
      context.strokeStyle = item === node || item === chosen ? ink.text : ink.ring;
      context.lineWidth = 2;
      context.stroke();
    }
  }
  if (arriving > 0.7) drawNames(context, ink, scene);
  context.globalAlpha = 1;
}

type Line = { source: PlacedNode; target: PlacedNode };
/** Adds a link to a path. Undefined when it is out of view. */
function traceLink(path: Path2D, { layout, camera, size }: Scene, link: Line) {
  const line = linkLine(layout, camera, size, link);
  const { a, b, bend } = line;
  if (Math.max(a.x, b.x) < 0 || Math.max(a.y, b.y) < 0 || Math.min(a.x, b.x) > size.width || Math.min(a.y, b.y) > size.height) return undefined;
  path.moveTo(a.x, a.y);
  if (bend) path.quadraticCurveTo(bend.x, bend.y, b.x, b.y); else path.lineTo(b.x, b.y);
  return { ...line.middle, length: line.length };
}
const isTogether = (layout: GraphLayout, { source, target }: Line) => layout.groupOf.get(source.id) === layout.groupOf.get(target.id);

/** What a link is to the highlighted record or the focus: part of it, or faded. */
export const isBright = ({ source, target }: Line, focus: Scene['focus'], node?: PlacedNode) =>
  node ? source === node || target === node : Boolean(focus?.has(source.id) && focus.has(target.id));

function drawLinks(context: CanvasRenderingContext2D, ink: Ink, scene: Scene, node?: PlacedNode) {
  const { layout, focus, fade, matches, selected, parts } = scene;
  const looks = LINK_LOOKS.map(() => ({ inner: new Path2D(), outer: new Path2D(), hub: new Path2D(), bright: new Path2D() }));
  const { hubs } = layout;
  const changed = { added: new Path2D(), removed: new Path2D() };
  for (const edge of layout.edges) {
    const look = looks[edge.style ?? 0]!;
    const hub = [edge.source.id, edge.target.id].find((id) => hubs.has(id));
    traceLink(isBright(edge, focus, node) || (hub && hub === selected) || (parts?.has(edge.source.id) && (edge.target.id === selected || parts.has(edge.target.id))) ? look.bright : edge.state ? changed[edge.state] : isTogether(layout, edge) ? look.inner
      : hub ? look.hub : look.outer, scene, edge);
  }
  // Many lines crossing get fainter, so the points stay in front.
  const crowd = Math.max(0.3, Math.min(1, 14 / Math.sqrt(layout.edges.length + 1)));
  // Boxes already say what belongs together, so there the links wait in the background until something is highlighted.
  const boxed = Boolean(layout.groups[0]?.box);
  const calm = (node || matches ? 0.25 : 1 - 0.75 * fade) * (boxed ? 0.35 : 1);
  const stroke = (path: Path2D, color: string, width: number, alpha: number, dash: readonly number[] = []) => {
    context.strokeStyle = color;
    context.lineWidth = width;
    context.globalAlpha = alpha;
    context.setLineDash(dash as number[]);
    context.stroke(path);
  };
  const colored = (index: number) => { const tone = linkTone(index); return tone ? ink.tones[tone - 1]! : undefined; };
  LINK_LOOKS.forEach((dash, index) => {
    const color = colored(index);
    const look = looks[index]!;
    stroke(look.outer, color ?? ink.muted, color ? 1.4 : 1, (color ? Math.max(0.5, 0.75 * crowd) : 0.42 * crowd) * calm * (boxed ? 0.7 : 1), dash);
    stroke(look.hub, color ?? ink.muted, 1, (color ? HUB_LINK : HUB_LINK * 0.8) * (boxed ? 0.6 : 1) * (node || matches ? 0.4 : 1 - 0.6 * fade), dash);
    stroke(look.inner, color ?? ink.muted, color ? 1.4 : 1.1, (color ? 0.8 : 0.55) * calm, dash);
  });
  stroke(changed.added, ink.added, 2, node ? 0.3 : 0.95);
  stroke(changed.removed, ink.removed, 2, node ? 0.3 : 0.95, [5, 4]);
  LINK_LOOKS.forEach((dash, index) => {
    const color = colored(index);
    stroke(looks[index]!.bright, color ?? ink.text, node ? 2 : color ? 1.6 : 1.25, color ? 1 : node ? 0.8 : 0.5, dash);
  });
  context.setLineDash([]);
  context.globalAlpha = 1;
}

/** Suggestions are dots with a question mark, never a line, so they are not taken for saved links. */
function drawSuggested(context: CanvasRenderingContext2D, ink: Ink, scene: Scene, node?: PlacedNode) {
  const { suggested, focus, fade, matches, hideLoose, layout } = scene;
  if (!suggested.length) return;
  const paths = { bright: new Path2D(), faint: new Path2D() };
  const marks: { x: number; y: number }[] = [];
  const few = suggested.length <= FEW_SUGGESTED;
  const quiet = Boolean(node || focus || matches);
  for (const line of suggested) {
    if (hideLoose && !(layout.groupOf.has(line.source.id) && layout.groupOf.has(line.target.id))) continue;
    const bright = !quiet || isBright(line, focus, node);
    const middle = traceLink(bright ? paths.bright : paths.faint, scene, line);
    if (middle && bright && (quiet || few) && middle.length > 46) marks.push(middle);
  }
  context.strokeStyle = ink.text;
  context.lineWidth = quiet ? 2.2 : 1.7;
  context.setLineDash(SUGGESTED_DASH);
  context.globalAlpha = 0.1 + 0.4 * (node || matches ? 0 : 1 - fade);
  context.stroke(paths.faint);
  context.globalAlpha = quiet ? 0.8 : layout.groups[0]?.box ? 0.35 : 0.5;
  context.stroke(paths.bright);
  context.setLineDash([]);
  context.globalAlpha = 1;
  if (marks.length > 60) return;
  context.font = `700 10px ${ink.font}`;
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  for (const { x, y } of marks) {
    context.beginPath();
    context.arc(x, y, 7.5, 0, Math.PI * 2);
    context.fillStyle = ink.card;
    context.fill();
    context.lineWidth = 1.2;
    context.stroke();
    context.fillStyle = ink.text;
    context.fillText('?', x, y + 0.5);
  }
}

/** Between bubbles, all links of a pair share one line that is thicker the more there are. */
function drawBundles(context: CanvasRenderingContext2D, ink: Ink, { layout, camera, size, active, focus }: Scene) {
  const chosen = active?.kind === 'group' ? active.group : undefined;
  const bundles = new Map<string, { a: { x: number; y: number }; b: { x: number; y: number }; count: number; bright: boolean }>();
  for (const { source, target } of layout.edges) {
    const a = layout.groupOf.get(source.id)!;
    const b = layout.groupOf.get(target.id)!;
    if (a === b) continue;
    const key = [a.anchor.id, b.anchor.id].sort().join('\u0000');
    const inFocus = Boolean(!chosen && focus?.has(source.id) && focus.has(target.id));
    const bundle = bundles.get(key);
    if (bundle) {
      bundle.count++;
      bundle.bright ||= inFocus;
    }
    else bundles.set(key, { a, b, count: 1, bright: a === chosen || b === chosen || inFocus });
  }
  for (const { a, b, count, bright } of bundles.values()) {
    const from = project(camera, size, a);
    const to = project(camera, size, b);
    context.beginPath();
    context.moveTo(from.x, from.y);
    context.lineTo(to.x, to.y);
    context.strokeStyle = bright ? ink.text : ink.muted;
    context.globalAlpha = bright ? 0.7 : chosen || focus ? 0.1 : 0.3;
    context.lineWidth = Math.min(7, 1 + Math.log2(count));
    context.stroke();
  }
  context.globalAlpha = 1;
}

function drawBubbles(context: CanvasRenderingContext2D, ink: Ink, { layout, camera, size, order, active, matches, focus }: Scene) {
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  for (const group of layout.groups) {
    const { x, y } = project(camera, size, group);
    const r = bubbleRadius(group, camera);
    const chosen = active?.kind === 'group' && active.group === group;
    const wanted = focus ?? matches;
    context.globalAlpha = wanted && !group.members.some((node) => wanted.has(node.id)) ? 0.2 : 1;
    context.beginPath();
    context.arc(x, y, r, 0, Math.PI * 2);
    context.fillStyle = ink.card;
    context.fill();
    const counts = new Map<number, number>();
    for (const node of group.members) {
      const { tone } = collectionMark(order, node.collectionId);
      counts.set(tone, (counts.get(tone) ?? 0) + 1);
    }
    let start = -Math.PI / 2;
    for (const [tone, count] of [...counts].sort((a, b) => b[1] - a[1])) {
      const end = start + count / group.members.length * Math.PI * 2;
      context.beginPath();
      context.arc(x, y, r - 2, start, end);
      context.strokeStyle = ink.tones[tone - 1]!;
      context.lineWidth = chosen ? 6 : 4;
      context.lineCap = 'butt';
      context.stroke();
      start = end;
    }
    context.fillStyle = ink.text;
    context.font = `600 ${Math.max(10, Math.min(18, r * 0.62))}px ${ink.font}`;
    if (r >= 10) context.fillText(String(group.members.length), x, y + 0.5);
  }
  context.globalAlpha = 1;
}

/** Every name has a halo in the colour of the ground, so lines do not run through its letters. */
function drawNames(context: CanvasRenderingContext2D, ink: Ink, scene: Scene) {
  const names = placeNames((font, text) => { context.font = `${font} ${ink.font}`; return measure(context, text); }, scene);
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  for (const { from, rect } of names) if (from) {
    context.beginPath();
    context.moveTo(from.x, from.y);
    context.lineTo(Math.max(rect[0], Math.min(rect[2], from.x)), Math.max(rect[1], Math.min(rect[3], from.y)));
    context.strokeStyle = ink.text;
    context.globalAlpha = 0.3;
    context.lineWidth = 0.75;
    context.stroke();
  }
  context.strokeStyle = ink.card;
  context.lineWidth = 5;
  for (const { lines, x: middle, y, font, faint, strength, left, rect } of names) {
    context.textAlign = left ? 'left' : 'center';
    const x = left ? rect[0] + PAD : middle;
    context.font = `${font} ${ink.font}`;
    const line = (index: number) => y + (index - (lines.length - 1) / 2) * lineHeight(font);
    context.globalAlpha = (faint ? 0.8 : 1) * strength;
    lines.forEach((text, index) => context.strokeText(text, x, line(index)));
    context.globalAlpha = (faint ? 0.75 : 1) * strength;
    context.fillStyle = faint ? ink.muted : ink.text;
    lines.forEach((text, index) => context.fillText(text, x, line(index)));
  }
}
