import { forceCollide, forceLink, forceSimulation, forceX, forceY, type SimulationNodeDatum } from 'd3-force';
import type { Graph } from '../types';
import { type Arrangement, type GroupTitle, placeSections, projectSections, timeSections } from './graph-arrange';
import { spaceNames } from './graph-space';
import { findHubs, type Group, groupRecords } from './graph-groups';

export type GraphNode = Graph['nodes'][number];
export interface PlacedNode extends GraphNode {
  x: number;
  y: number;
  r: number;
}

/** A likely connection from the review, with the reasons in words. */
export interface SuggestedEdge { source: string; target: string; words: string[]; label: string }

type Comparison = { state?: 'added' | 'removed' };
type Joined<N, E> = Omit<E, 'source' | 'target'> & { source: N; target: N };
/** `words` is what the link says, and `style` how links with these words are drawn, counted from 0. */
type Edge = Graph['edges'][number] & Comparison & { style?: number; words?: string };

export interface PlacedGroup extends Group<PlacedNode> {
  x: number;
  y: number;
  r: number;
  /** A group in a box, with room for its name at the top, instead of in a circle. */
  box?: Box;
  heading?: number;
  /** On a tall screen, the height kept free above the circle for its name, and half the width. */
  name?: number;
  half?: number;
  /** What names the group when its anchor does not. */
  title?: GroupTitle;
}

export interface Box { x: number; y: number; width: number; height: number }

/** The sheet of records without links, under its own heading. */
export interface LooseArea extends Box { heading: number; members: PlacedNode[] }

export interface GraphLayout {
  nodes: PlacedNode[];
  groups: PlacedGroup[];
  /** The area that holds every record without links. */
  loose?: LooseArea;
  edges: Joined<PlacedNode, Edge>[];
  groupOf: Map<string, PlacedGroup>;
  bounds: Box;
  /** Records linked to many groups at once, whose links are drawn faintly. */
  hubs: ReadonlySet<string>;
  /** From 0 to 1 while the records are still on their way here. */
  arriving?: number;
}

/** The distance between neighbouring points. The camera uses it to tell when points stop being readable. */
export const SPACING = 26;
const LOOSE_SPACING = 21;
/** With fewer pixels than this between records, a view shows one bubble per group instead. */
export const TELL_APART = 8;
/** Room over a group, or over the unlinked area, for its name. */
const NAME = 26;

/** On a tall screen names stand above their circles: the height of two lines and one, and the least width, in pixels of a phone. */
const TALL = { width: 322, side: 358, margins: 76, names: [36, 21], gap: 6, half: 44, most: 24 };

/** A point grows with its links, slowly, so hubs stand out without hiding others. */
export const nodeRadius = (degree: number) => 4.5 + Math.min(9.5, Math.sqrt(degree) * 1.9);

const GOLDEN = Math.PI * (3 - Math.sqrt(5));

/** Places the anchor in the middle and the rest in a disc around it, one wedge per collection, best connected inside. */
function fillDisc({ anchor, members }: Group<PlacedNode>) {
  const others = members.filter((node) => node !== anchor);
  anchor.x = 0;
  anchor.y = 0;
  const spots = others.map((_, index) => {
    const radius = SPACING * 0.6 * Math.sqrt(index + 2.4);
    const angle = (index + 1) * GOLDEN;
    return { x: Math.cos(angle) * radius, y: Math.sin(angle) * radius, radius, turn: (angle % (Math.PI * 2)) };
  }).sort((a, b) => a.turn - b.turn);
  const kinds = new Map<string, PlacedNode[]>();
  for (const node of others) kinds.set(node.collectionId, [...kinds.get(node.collectionId) ?? [], node]);
  let used = 0;
  for (const [, nodes] of [...kinds].sort(([a, x], [b, y]) => y.length - x.length || (a < b ? -1 : 1))) {
    const wedge = spots.slice(used, used + nodes.length).sort((a, b) => a.radius - b.radius);
    nodes.forEach((node, index) => { node.x = wedge[index]!.x; node.y = wedge[index]!.y; });
    used += nodes.length;
  }
  return Math.max(anchor.r, ...others.map((node) => Math.hypot(node.x, node.y) + node.r)) + 9;
}

type Pair = { source: PlacedGroup; target: PlacedGroup; count: number };
type Tall = { aspect: number; loose: number };
type Place = Pick<PlacedGroup, 'x' | 'y' | 'name' | 'half'>;
/** The last places worked out. The same groups always get the same ones, so opening Graph again need not repeat the work. */
const known = new Map<string, Place[]>();
const KNOWN = 6;

/** Gives every group its place, and its records theirs around it. */
function placeGroups(groups: PlacedGroup[], links: Pair[], area: number, aspect: number, tall?: Tall, wide?: number) {
  // Everything the places depend on.
  const key = JSON.stringify([groups.map(({ anchor, r }) => [anchor.id, r, anchor.title.trim().length]), links.map(({ source, target, count }) => [source.anchor.id, target.anchor.id, count]), area, aspect, tall, wide]);
  const before = known.get(key);
  if (before) groups.forEach((group, index) => Object.assign(group, before[index]));
  else {
    spread(groups, links, area, aspect, tall, wide);
    if (known.size >= KNOWN) known.delete(known.keys().next().value!);
    known.set(key, groups.map(({ x, y, name, half }) => ({ x, y, name, half })));
  }
  for (const group of groups) {
    for (const node of group.members) {
      node.x += group.x;
      node.y += group.y;
    }
  }
}

/** Spreads the groups evenly over a box of the wanted shape, linked groups near each other. */
function spread(groups: PlacedGroup[], links: Pair[], area: number, aspect: number, tall?: Tall, wide?: number) {
  const width = Math.sqrt(area * aspect);
  const height = area / width;
  // Two irrational steps cover a rectangle without gaps or rows, so its corners are used as well.
  const items = groups.map((group, index): SimulationNodeDatum & { group: PlacedGroup; x: number; y: number; size: number } => ({
    group, size: group.r + 5 + NAME / 2,
    x: ((0.5 + index * 0.7548776662) % 1 - 0.5) * width,
    y: ((0.5 + index * 0.569840291) % 1 - 0.5) * height,
  }));
  const itemOf = new Map(items.map((item) => [item.group, item]));
  const inside = () => {
    for (const item of items) {
      const x = Math.max(0, width / 2 - item.size);
      const y = Math.max(0, height / 2 - item.size);
      item.x = Math.max(-x, Math.min(x, item.x));
      item.y = Math.max(-y, Math.min(y, item.y));
    }
  };
  const pull = groups.length > 40 ? 0.001 : 0.03;
  forceSimulation(items)
    .force('link', forceLink(links.map(({ source, target, count }) => ({ source: itemOf.get(source)!, target: itemOf.get(target)!, count })))
      .distance(({ source, target }) => (source as typeof items[number]).size + (target as typeof items[number]).size)
      .strength(({ count }) => Math.min(0.25, pull * count)))
    .force('collide', forceCollide<typeof items[number]>((item) => item.size).strength(0.9).iterations(4))
    .force('inside', inside)
    .stop().tick(groups.length > 120 ? 110 : 220);
  // Whatever side is still short moves apart, which never makes groups touch.
  const span = (axis: 'x' | 'y') => {
    const places = items.map((item) => item[axis]);
    const between = Math.max(...places) - Math.min(...places);
    const whole = Math.max(...items.map((item) => item[axis] + item.size)) - Math.min(...items.map((item) => item[axis] - item.size));
    return { between, whole };
  };
  const [across, down] = [span('x'), span('y')];
  const widen = (side: { between: number; whole: number }, wanted: number) =>
    side.between > 0 ? Math.max(1, Math.min(1.8, 1 + (wanted - side.whole) / side.between)) : 1;
  const [wider, taller] = [widen(across, down.whole * aspect), widen(down, across.whole / aspect)];
  for (const { group, x, y } of items) {
    group.x = x * wider;
    group.y = y * taller + NAME / 2;
  }
  if (tall) placeInRows(groups, tall.aspect, tall.loose);
  else if (wide) spaceNames(groups, { width: wide, height: wide / aspect }, TELL_APART / SPACING * 1.15);
}

/**
 * Sets the groups of a tall picture in rows, near where they were, with a strip above each circle for its name.
 * The number of rows is the one that shows everything largest. Two lines give way to one only when that helps a lot.
 */
function placeInRows(groups: PlacedGroup[], aspect: number, below: number) {
  const byHeight = [...groups].sort((a, b) => a.y - b.y || (a.anchor.id < b.anchor.id ? -1 : 1));
  let best: { rows: PlacedGroup[][]; pixel: number; name: number; cost: number } | undefined;
  for (const [index, name] of TALL.names.entries()) for (let count = 1; count <= groups.length; count++) {
    const rows = Array.from({ length: count }, (_, row) => byHeight.slice(Math.round(row * groups.length / count), Math.round((row + 1) * groups.length / count)));
    const columns = Math.max(...rows.map((row) => row.length));
    const free = [TALL.width - TALL.gap * (columns - 1), TALL.side / aspect - TALL.margins - (name + TALL.gap) * count] as const;
    if (free[0] < columns * TALL.half * 2 || free[1] <= 0) continue;
    const across = Math.max(...rows.map((row) => row.reduce((sum, group) => sum + group.r * 2, 0)));
    const down = rows.reduce((sum, row) => sum + Math.max(...row.map((group) => group.r)) * 2, below);
    // World units in one pixel of the view: the smaller, the larger everything is drawn.
    const pixel = Math.max(across / free[0], down / free[1], 0.5);
    const cost = pixel * (1 + index * 0.25);
    if (!best || cost < best.cost) best = { rows, pixel, name, cost };
  }
  if (!best) return;
  const { rows, pixel, name } = best;
  const width = TALL.width * pixel;
  let top = 0;
  for (const row of rows) {
    row.sort((a, b) => a.x - b.x || (a.anchor.id < b.anchor.id ? -1 : 1));
    const high = Math.max(...row.map((group) => group.r));
    // Each takes a share of the width by its size, so a name can be as wide as the share.
    const least = TALL.half * pixel;
    const spare = (width - TALL.gap * pixel * (row.length - 1) - row.reduce((sum, group) => sum + Math.max(least, group.r) * 2, 0)) / row.length;
    let left = -width / 2;
    for (const group of row) {
      group.name = name * pixel;
      group.half = Math.max(least, group.r) + Math.max(0, spare) / 2;
      group.x = left + group.half;
      group.y = top + group.name + high;
      left += group.half * 2 + TALL.gap * pixel;
    }
    top += name * pixel + high * 2 + TALL.gap * pixel;
  }
}

function boundsOf(groups: PlacedGroup[]): Box {
  if (groups[0]?.box) return unite(groups.map((group) => group.box!))!;
  const side = (group: PlacedGroup) => Math.max(group.half ?? 0, group.r);
  const left = Math.min(...groups.map((group) => group.x - side(group)));
  const top = Math.min(...groups.map((group) => group.y - group.r - (group.name ?? NAME)));
  return {
    x: left, y: top,
    width: Math.max(...groups.map((group) => group.x + side(group))) - left,
    height: Math.max(...groups.map((group) => group.y + group.r)) - top,
  };
}

const FRAME = 12;
const GAP = 34;

/** The size of the sheet of unlinked records, beside groups of this height or under groups of this width. */
function sheetSize(total: number, side: boolean, length: number) {
  // The sheet stays wide enough, and its heading high enough, to read its name once the whole graph is in view.
  const heading = Math.max(NAME, length * (side ? 0.04 : 0.07));
  const most = Math.max(1, Math.floor((length - FRAME * 2) / LOOSE_SPACING));
  const columns = side
    ? Math.max(7, Math.ceil(length * 0.2 / LOOSE_SPACING), Math.ceil(total / Math.max(1, Math.floor((length - heading - FRAME * 2) / LOOSE_SPACING))))
    : Math.max(7, most);
  return { columns, heading, width: columns * LOOSE_SPACING + FRAME * 2, height: Math.ceil(total / columns) * LOOSE_SPACING + heading + FRAME * 2 };
}

/** Pixels its name takes in either language. */
const LOOSE_NAME = 150;

/** Lays the unlinked records out as a sheet where it makes the whole picture smallest, in a gap between groups if one is free. */
function placeLoose(members: PlacedNode[], linked: Box | undefined, groups: PlacedGroup[], aspect: number, wide?: number): LooseArea {
  const total = members.length;
  const cost = (box: Box) => Math.max(box.height, box.width / aspect);
  let best: { box: Box; columns: number; heading: number; cost: number } | undefined;
  if (!linked) {
    const { columns, heading, width, height } = sheetSize(total, false, Math.sqrt(total * aspect) * LOOSE_SPACING + FRAME * 2);
    best = { box: { x: 0, y: 0, width, height }, columns, heading, cost: 0 };
  } else {
    const heading = Math.max(NAME, cost(linked) * (aspect < 1 ? 0.045 : 0.03));
    // The sheet is at least wide enough for its name once the whole graph is in view.
    const name = aspect < 1 ? linked.width * 0.5 : wide ? cost(linked) * aspect * LOOSE_NAME / wide : 0;
    const least = Math.max(6, Math.ceil((name - FRAME * 2) / LOOSE_SPACING));
    const shapes = new Set(Array.from({ length: 18 }, (_, index) => Math.max(least, Math.min(Math.max(total, 6), Math.round(6 * 1.32 ** index)))));
    const steps = 24;
    for (const columns of shapes) {
      const size = { width: columns * LOOSE_SPACING + FRAME * 2, height: Math.ceil(total / columns) * LOOSE_SPACING + heading + FRAME * 2 };
      const left = linked.x - size.width - GAP;
      const top = linked.y - size.height - GAP;
      const [across, down] = [linked.width + size.width + GAP * 2, linked.height + size.height + GAP * 2];
      for (let i = 0; i <= steps; i++) for (let j = 0; j <= steps; j++) {
        const box = { ...size, x: left + across * i / steps, y: top + down * j / steps };
        // The top right is where people expect it, so it wins among places that are as good.
        const price = cost(unite([linked, box])!) * (1 + 0.004 * (steps - i + j) / steps);
        if (best && price >= best.cost) continue;
        const free = groups.every((group) => group.half && group.name
          ? box.x > group.x + Math.max(group.half, group.r) + FRAME || box.x + box.width < group.x - Math.max(group.half, group.r) - FRAME || box.y > group.y + group.r + FRAME || box.y + box.height < group.y - group.r - group.name - FRAME
          : Math.hypot(Math.max(box.x - group.x, 0, group.x - box.x - box.width), Math.max(box.y - group.y, 0, group.y - NAME - box.y - box.height)) > group.r + FRAME);
        if (free) best = { box, columns, heading, cost: price };
      }
    }
  }
  const { box, columns, heading } = best!;
  members.forEach((node, index) => {
    node.x = box.x + FRAME + (index % columns + 0.5) * LOOSE_SPACING;
    node.y = box.y + FRAME + heading + (Math.floor(index / columns) + 0.5) * LOOSE_SPACING;
  });
  return { ...box, heading, members };
}

/** The shape left for the groups once the sheet has its place. */
function linkedAspect(area: number, total: number, aspect: number) {
  let shape = aspect;
  for (let i = 0; total && i < 6; i++) {
    const height = Math.sqrt(area / shape);
    const width = area / height;
    if (aspect >= 1) shape = aspect - (sheetSize(total, true, height).width + GAP) / height;
    else shape = width / Math.max(width / 4, width / aspect - sheetSize(total, false, width).height - GAP);
    shape = Math.max(0.3, Math.min(4, shape));
  }
  return shape;
}

/** The shapes a layout is made for. Small changes of the window keep the same picture. */
export const layoutAspect = (width: number, height: number) =>
  2 ** (Math.round(Math.log2(Math.max(0.35, Math.min(3.5, width / Math.max(1, height)))) * 3) / 3);

/** The width a layout is made for, in steps of a tenth. Never more than there is, so names keep their room. */
export const layoutWidth = (width: number) => 2 ** (Math.floor(Math.log2(Math.max(320, width)) * 8) / 8);

/** The records and links a view shows, before they have a place. */
export interface GraphContent {
  nodes: GraphNode[];
  edges: Joined<GraphNode, Edge>[];
  suggested: Joined<GraphNode, SuggestedEdge>[];
}

function join<N extends GraphNode, E extends { source: string; target: string }>(nodes: N[], edges: E[]): Joined<N, E>[] {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  return edges.flatMap((edge) => {
    const source = byId.get(edge.source);
    const target = byId.get(edge.target);
    return source && target && source !== target ? [{ ...edge, source, target }] : [];
  });
}

/** Leaves out hidden and generated records, and links whose ends are not both shown. */
export function graphContent(graph: Graph, linkedOnly: boolean, suggestions: SuggestedEdge[] = []): GraphContent {
  const nodes = graph.nodes.filter((node) =>
    (!linkedOnly || node.degree > 0) && !('hidden' in node && node.hidden) && !('synthetic' in node && node.synthetic));
  return { nodes, edges: join(nodes, graph.edges as Edge[]), suggested: join(nodes, suggestions) };
}

export interface LayoutOptions {
  linkedOnly: boolean;
  /** Collections that hold projects. */
  projects?: ReadonlySet<string>;
  aspect?: number;
  /** The width of the view in pixels, from which names get room of their own. */
  width?: number;
  arrangement?: Arrangement;
}

/** Every record as a point near the ones it links to. The same graph always gives the same picture. */
export function layoutGraph(graph: Graph, { linkedOnly, projects = new Set(), aspect = 1.6, width = 0, arrangement = 'groups' }: LayoutOptions): GraphLayout {
  const nodes = graphContent(graph, linkedOnly).nodes.map((node): PlacedNode => ({ ...node, x: 0, y: 0, r: nodeRadius(node.degree) }));
  const edges = join(nodes, graph.edges as Edge[]);
  const links = edges.map(({ source, target }) => ({ source: source.id, target: target.id }));
  const hubs = findHubs(nodes, links, projects);
  if (arrangement !== 'groups' && nodes.length) {
    const groups = placeSections(arrangement === 'time' ? timeSections(nodes) : projectSections(nodes, links, projects, hubs), arrangement, aspect);
    return { nodes, groups, edges, groupOf: new Map(groups.flatMap((group) => group.members.map((node) => [node.id, group] as const))), bounds: boundsOf(groups), hubs };
  }

  const groups = groupRecords(nodes, links, projects, hubs)
    .map((group): PlacedGroup => ({ ...group, x: 0, y: 0, r: fillDisc(group) }));
  const groupOf = new Map(groups.flatMap((group) => group.members.map((node) => [node.id, group] as const)));
  const loose = nodes.filter((node) => !groupOf.has(node.id));
  const sizes = new Map<string, number>();
  for (const node of loose) sizes.set(node.collectionId, (sizes.get(node.collectionId) ?? 0) + 1);
  loose.sort((a, b) => sizes.get(b.collectionId)! - sizes.get(a.collectionId)! || a.collectionId.localeCompare(b.collectionId)
    || a.title.localeCompare(b.title) || a.id.localeCompare(b.id));

  let bounds: Box | undefined;
  if (groups.length) {
    const area = groups.reduce((sum, group) => sum + (2 * (group.r + 5 + NAME / 2)) ** 2, 0) * 1.22;
    const pairs = new Map<string, { source: PlacedGroup; target: PlacedGroup; count: number }>();
    for (const edge of edges) {
      const [source, target] = [groupOf.get(edge.source.id)!, groupOf.get(edge.target.id)!];
      // A hub would only pull everything towards itself.
      if (source === target || hubs.has(edge.source.id) || hubs.has(edge.target.id)) continue;
      const key = [source.anchor.id, target.anchor.id].sort().join('\u0000');
      const pair = pairs.get(key);
      if (pair) pair.count++;
      else pairs.set(key, { source, target, count: 1 });
    }
    // A small sheet finds a gap; a large one needs a side of its own.
    const large = loose.length * LOOSE_SPACING ** 2 > area * 0.3;
    placeGroups(groups, [...pairs.values()], area, large ? linkedAspect(area, loose.length, aspect) : aspect,
      aspect < 1 && groups.length <= TALL.most ? { aspect, loose: loose.length ? sheetSize(loose.length, false, Math.sqrt(area * aspect)).height + GAP : 0 } : undefined, aspect >= 1 ? width : undefined);
    bounds = boundsOf(groups);
  }
  const sheet = loose.length ? placeLoose(loose, bounds, groups, aspect, width) : undefined;
  if (sheet) bounds = unite([sheet, ...(bounds ? [bounds] : [])]);
  return { nodes, groups, loose: sheet, edges, groupOf, bounds: bounds ?? { x: 0, y: 0, width: 1, height: 1 }, hubs };
}

/** The part of a layout a filter leaves, with every point where it was. */
export interface GraphPart { nodes: ReadonlySet<string>; edge?: (edge: GraphLayout['edges'][number]) => boolean }

export function showPart(layout: GraphLayout, part: GraphPart): GraphLayout {
  const has = (node: PlacedNode) => part.nodes.has(node.id);
  const groups = layout.groups.flatMap((group) => {
    const members = group.members.filter(has);
    return members.length ? [{ ...group, members }] : [];
  });
  const members = layout.loose?.members.filter(has) ?? [];
  const loose = layout.loose && members.length ? { ...layout.loose, members } : undefined;
  return {
    nodes: layout.nodes.filter(has), groups, loose, hubs: layout.hubs,
    edges: layout.edges.filter((edge) => has(edge.source) && has(edge.target) && (!part.edge || part.edge(edge))),
    groupOf: new Map(groups.flatMap((group) => group.members.map((node) => [node.id, group] as const))),
    bounds: unite([...(groups.length ? [boundsOf(groups)] : []), ...(loose ? [loose] : [])]) ?? layout.bounds,
  };
}

export function unite(boxes: Box[]): Box | undefined {
  if (!boxes.length) return undefined;
  const x = Math.min(...boxes.map((box) => box.x));
  const y = Math.min(...boxes.map((box) => box.y));
  return { x, y, width: Math.max(...boxes.map((box) => box.x + box.width)) - x, height: Math.max(...boxes.map((box) => box.y + box.height)) - y };
}

/** The box around some points, with room for their names. */
export const boxAround = (nodes: PlacedNode[], room = 36) =>
  unite(nodes.map((node) => ({ x: node.x - room, y: node.y - room, width: room * 2, height: room * 2 })));
