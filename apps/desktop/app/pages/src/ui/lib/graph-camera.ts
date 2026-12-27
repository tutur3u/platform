import { type Box, boxAround, type GraphLayout, type PlacedGroup, type PlacedNode, SPACING, TELL_APART, unite } from './graph-layout';

/** World point at the middle of the view, and pixels per world unit. */
export interface Camera {
  x: number; y: number; scale: number;
  /** How long the way there takes: 0 for a drag, which must follow the hand. */
  ms?: number;
}
export interface Size { width: number; height: number }

const MARGIN = 18;
const LARGEST = 6;

export function fitBox(box: Box, { width, height }: Size, most = 2): Camera {
  // On a tall screen the graph reaches both sides, so the zoom buttons get a strip of their own.
  const foot = height > width ? 40 : 0;
  const scale = Math.max(0.02, Math.min(most, (width - MARGIN * 2) / Math.max(1, box.width), (height - MARGIN * 2 - foot) / Math.max(1, box.height)));
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 + foot / 2 / scale, scale };
}

/** The best view of a box below what lies over the top edge, `head` pixels high. */
export function fitUnder(box: Box, size: Size, head: number, most?: number): Camera {
  const view = fitBox(box, { ...size, height: Math.max(120, size.height - head) }, most);
  return { ...view, y: view.y - head / 2 / view.scale };
}

/** The zoom buttons in the lower left corner, with the space around them. */
const BUTTONS = { width: 96, height: 60 };

function underButtons({ groups, loose }: GraphLayout, camera: Camera, size: Size) {
  const low = size.height - BUTTONS.height;
  const covers = (box: Box) => {
    const { x, y } = project(camera, size, box);
    return x < BUTTONS.width && y + box.height * camera.scale > low;
  };
  return Boolean(loose && covers(loose)) || groups.some((group) => {
    if (group.box) return covers(group.box);
    const { x, y } = project(camera, size, group);
    return Math.hypot(Math.max(0, x - BUTTONS.width), Math.max(0, low - y)) < group.r * camera.scale;
  });
}

/** The room names need around the groups, in pixels. The bounds of a layout grow with the zoom, and names do not. */
const NAMES = { side: 24, head: 28 };

/** The groups themselves, as large as they fit with room for names, so a few records take all of the space. */
function fitGroups({ groups, loose, bounds }: GraphLayout, size: Size, head: number): Camera {
  const box = unite([...groups.map((group) => group.box ?? { x: group.x - group.r, y: group.y - group.r, width: group.r * 2, height: group.r * 2 }), ...(loose ? [loose] : [])]);
  return fitUnder(box ?? bounds, { width: size.width - NAMES.side * 2, height: size.height }, head + NAMES.head, LARGEST);
}

/**
 * The view of the whole graph, with nothing of it under the bars at the top or the zoom buttons. It gives way to
 * the buttons only as far as needed, to the side or upwards, whichever leaves the graph larger. With `fill` a few
 * records take all of the space instead of staying together in the middle.
 */
export function fitWhole(layout: GraphLayout, size: Size, head: number, fill = false): Camera {
  const fit = (space: Size) => {
    const whole = fitUnder(layout.bounds, space, head);
    const near = fill ? fitGroups(layout, space, head) : whole;
    return near.scale > whole.scale ? near : whole;
  };
  const view = fit(size);
  if (!underButtons(layout, view, size)) return view;
  const away = (left: number, foot: number) => {
    for (const part of [0.25, 0.5, 0.75, 1]) {
      const [x, y] = [left * part, foot * part];
      const inner = fit({ width: size.width - x, height: size.height - y });
      const moved = { ...inner, x: inner.x - x / 2 / inner.scale, y: inner.y + y / 2 / inner.scale };
      if (!underButtons(layout, moved, size)) return moved;
    }
    return undefined;
  };
  const ways = [away(BUTTONS.width, 0), away(0, BUTTONS.height)].filter((way) => way !== undefined);
  return ways.length ? ways.reduce((best, way) => way.scale > best.scale ? way : best) : view;
}

export const zoomRange = (fit: Camera) => ({ least: fit.scale * 0.4, most: Math.max(LARGEST, fit.scale * 4) });

/** Bubbles stand in for groups only when zoomed well out, or when the points themselves would be too close to tell apart. */
export const isCollapsed = (camera: Camera, fit: Camera) => camera.scale * SPACING < TELL_APART || camera.scale < fit.scale * 0.6;

/** Zooms around a point of the view, and moves by that many pixels. The graph never leaves the view. */
export function moveCamera(camera: Camera, size: Size, fit: Camera, bounds: Box, change: { factor?: number; at?: { x: number; y: number }; dx?: number; dy?: number }): Camera {
  const { factor = 1, at = { x: size.width / 2, y: size.height / 2 }, dx = 0, dy = 0 } = change;
  const { least, most } = zoomRange(fit);
  const scale = Math.max(least, Math.min(most, camera.scale * factor));
  const keep = 1 / camera.scale - 1 / scale;
  const x = camera.x + (at.x - size.width / 2) * keep - dx / scale;
  const y = camera.y + (at.y - size.height / 2) * keep - dy / scale;
  return {
    scale,
    x: Math.max(bounds.x, Math.min(bounds.x + bounds.width, x)),
    y: Math.max(bounds.y, Math.min(bounds.y + bounds.height, y)),
  };
}

export const project = (camera: Camera, { width, height }: Size, point: { x: number; y: number }) =>
  ({ x: (point.x - camera.x) * camera.scale + width / 2, y: (point.y - camera.y) * camera.scale + height / 2 });

/** Points shrink more slowly than the distances between them, and grow more slowly too. */
export const drawnRadius = (node: PlacedNode, camera: Camera) => Math.max(1.8, node.r * Math.min(1.7, camera.scale ** 0.8));

export type Target = { kind: 'node'; node: PlacedNode } | { kind: 'group'; group: PlacedGroup } | { kind: 'loose' };
export const targetKey = (target?: Target) =>
  !target ? '' : target.kind === 'node' ? target.node.id : target.kind === 'group' ? `group ${target.group.anchor.id}` : 'loose';

/** Smaller than the group it stands for, so its name has room beside it. */
export const bubbleRadius = (group: PlacedGroup, camera: Camera) => Math.max(9, group.r * camera.scale * 0.6);

/** What is under a point of the view: the closest record within reach, or a bubble. */
export function pick(layout: GraphLayout, camera: Camera, size: Size, collapsed: boolean, at: { x: number; y: number }, reach = 9): Target | undefined {
  if (collapsed) {
    const group = layout.groups.find((item) => {
      const { x, y } = project(camera, size, item);
      return Math.hypot(x - at.x, y - at.y) <= bubbleRadius(item, camera);
    });
    if (group) return { kind: 'group', group };
    if (!layout.loose) return undefined;
    const corner = project(camera, size, layout.loose);
    const inside = at.x >= corner.x && at.y >= corner.y && at.x <= corner.x + layout.loose.width * camera.scale && at.y <= corner.y + layout.loose.height * camera.scale;
    return inside ? { kind: 'loose' } : undefined;
  }
  let best: PlacedNode | undefined;
  let distance = Infinity;
  for (const node of layout.nodes) {
    const { x, y } = project(camera, size, node);
    const gap = Math.hypot(x - at.x, y - at.y) - drawnRadius(node, camera);
    if (gap < distance && gap <= reach) {
      best = node;
      distance = gap;
    }
  }
  return best && { kind: 'node', node: best };
}

/** The next thing in a direction, for arrow keys: near ones first, and those off to the side count as further. */
export function step<T extends { x: number; y: number }>(items: T[], from: T, dx: number, dy: number): T | undefined {
  let best: T | undefined;
  let cost = Infinity;
  for (const item of items) {
    const along = (item.x - from.x) * dx + (item.y - from.y) * dy;
    if (item === from || along <= 0.5) continue;
    const across = Math.abs((item.x - from.x) * dy) + Math.abs((item.y - from.y) * dx);
    if (across > along * 2) continue;
    if (along + across * 2 < cost) {
      best = item;
      cost = along + across * 2;
    }
  }
  return best;
}

/** Where a link runs: straight inside a group, in a bow between groups. */
export function linkLine(layout: GraphLayout, camera: Camera, size: Size, { source, target }: { source: PlacedNode; target: PlacedNode }) {
  const [a, b] = [project(camera, size, source), project(camera, size, target)];
  const length = Math.hypot(a.x - b.x, a.y - b.y);
  if (layout.groupOf.get(source.id) === layout.groupOf.get(target.id)) return { a, b, length, middle: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } };
  const bend = { x: (a.x + b.x) / 2 + (b.y - a.y) * 0.1, y: (a.y + b.y) / 2 - (b.x - a.x) * 0.1 };
  return { a, b, bend, length, middle: { x: (a.x + b.x) / 4 + bend.x / 2, y: (a.y + b.y) / 4 + bend.y / 2 } };
}

const EDGE = 18;
/** Moves a view that shows empty ground on one side while the graph is cut off on the other. `keep` stays in sight. */
export function settle(view: Camera, bounds: Box, keep: Box, { width, height }: Size): Camera {
  const axis = (middle: number, half: number, start: number, end: number, first: number, last: number) => {
    const room = EDGE / view.scale;
    const [low, high] = [start - room, end + room];
    const before = low - (middle - half);
    const after = middle + half - high;
    if (before > 0 && after < 0) return middle + Math.max(0, Math.min(before, -after, first - (middle - half)));
    if (after > 0 && before < 0) return middle - Math.max(0, Math.min(after, -before, middle + half - last));
    return middle;
  };
  return {
    ...view,
    x: axis(view.x, width / 2 / view.scale, bounds.x, bounds.x + bounds.width, keep.x, keep.x + keep.width),
    y: axis(view.y, height / 2 / view.scale, bounds.y, bounds.y + bounds.height, keep.y, keep.y + keep.height),
  };
}

/** The part of the graph a view shows. */
export const viewBox = ({ x, y, scale }: Camera, { width, height }: Size): Box =>
  ({ x: x - width / 2 / scale, y: y - height / 2 / scale, width: width / scale, height: height / scale });

/** A smaller view than this share of the best one is too high a price for showing the unlinked records too. */
const WORTH = 0.72;

/**
 * The view that shows everything in focus, with room at the edges for its names. The sheet of unlinked records is
 * left out when only a corner of it would show, but never while something on it is in focus.
 */
export function frameFocus(layout: GraphLayout, focus: Set<string>, size: Size, fit: Camera, head: number): { view: Camera; hideLoose: boolean; loose: boolean } | undefined {
  const nodes = layout.nodes.filter((node) => focus.has(node.id));
  const points = boxAround(nodes, 0);
  if (!points) return undefined;
  // The bars over the top edge keep clear of what is in focus.
  const room = { ...size, height: Math.max(120, size.height - head) };
  const under = (view: Camera) => ({ ...view, y: view.y - head / 2 / view.scale });
  // Names have one size on the screen, so the room for them is in pixels.
  const side = Math.min(96, room.width * 0.17);
  const top = Math.min(56, room.height * 0.17);
  const inner = { width: room.width - side * 2, height: room.height - top * 2 };
  const scale = Math.max(fit.scale * 0.4, Math.min(2.2, inner.width / Math.max(1, points.width), inner.height / Math.max(1, points.height)));
  const box = { x: points.x - side / scale, y: points.y - top / scale, width: points.width + side * 2 / scale, height: points.height + top * 2 / scale };
  const view = settle({ x: box.x + box.width / 2, y: box.y + box.height / 2, scale }, layout.bounds, box, room);
  const { loose } = layout;
  if (nodes.some((node) => !layout.groupOf.has(node.id))) return { view: under(view), hideLoose: false, loose: true };
  if (!loose) return { view: under(view), hideLoose: false, loose: false };
  const seen = viewBox(view, room);
  const apart = loose.x > seen.x + seen.width || loose.x + loose.width < seen.x || loose.y > seen.y + seen.height || loose.y + loose.height < seen.y;
  const inside = loose.x >= seen.x && loose.y >= seen.y && loose.x + loose.width <= seen.x + seen.width && loose.y + loose.height <= seen.y + seen.height;
  if (apart || inside) return { view: under(view), hideLoose: false, loose: false };
  // The unlinked records come into view whole when that costs little, and otherwise leave it.
  const both = fitBox(unite([box, loose])!, room, 2.2);
  const worth = both.scale >= view.scale * WORTH;
  return { view: under(worth ? both : view), hideLoose: !worth, loose: false };
}
