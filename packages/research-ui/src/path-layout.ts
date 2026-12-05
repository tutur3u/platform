/** How sure Research is about one link on a path. */
export type PathLinkStatus = 'checked' | 'likely' | 'context';

export interface PathNode {
  id: string;
  label: string;
  /** Nodes on the answer's path, in path order; the rest are context. */
  onPath: boolean;
}

export interface PathLink {
  from: string;
  to: string;
  status: PathLinkStatus;
}

export interface PathGraph {
  nodes: readonly PathNode[];
  links: readonly PathLink[];
}

export interface PlacedNode extends PathNode {
  x: number;
  y: number;
  r: number;
  /** The label as drawn: whole code points, shortened with an ellipsis. */
  shortLabel: string;
}

export interface PlacedLink extends PathLink {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export interface PathLayout {
  width: number;
  height: number;
  nodes: PlacedNode[];
  links: PlacedLink[];
}

export const PATH_MAP_WIDTH = 320;
export const PATH_MAP_HEIGHT = 168;
/** More than this many nodes stops being readable at mini-map size. */
export const PATH_MAP_MAX_NODES = 12;
const LABEL_CODE_POINTS = 18;
const PATH_Y = [92, 52];
const CONTEXT_Y = 128;
const MARGIN_X = 44;

export function shortenLabel(label: string, limit = LABEL_CODE_POINTS): string {
  const points = Array.from(label.trim());
  return points.length <= limit
    ? points.join('')
    : `${points.slice(0, limit - 1).join('')}…`;
}

const spread = (count: number, index: number, from: number, to: number) =>
  count <= 1 ? (from + to) / 2 : from + ((to - from) * index) / (count - 1);

/**
 * Places a small path graph with computed numbers only: path nodes on a
 * gentle zigzag from left to right, context nodes on a row beneath the path
 * node they hang from. Links to unknown nodes are dropped.
 */
export function layoutPath(graph: PathGraph): PathLayout {
  const nodes = graph.nodes.slice(0, PATH_MAP_MAX_NODES);
  const path = nodes.filter((node) => node.onPath);
  const context = nodes.filter((node) => !node.onPath);
  const placed = new Map<string, PlacedNode>();

  path.forEach((node, index) => {
    placed.set(node.id, {
      ...node,
      x: Math.round(
        spread(path.length, index, MARGIN_X, PATH_MAP_WIDTH - MARGIN_X)
      ),
      y: PATH_Y[index % 2] ?? PATH_Y[0]!,
      r: 14,
      shortLabel: shortenLabel(node.label),
    });
  });
  context.forEach((node, index) => {
    placed.set(node.id, {
      ...node,
      x: Math.round(
        spread(context.length, index, MARGIN_X, PATH_MAP_WIDTH - MARGIN_X)
      ),
      y: CONTEXT_Y,
      r: 9,
      shortLabel: shortenLabel(node.label),
    });
  });

  const links = graph.links.flatMap((link) => {
    const from = placed.get(link.from);
    const to = placed.get(link.to);
    if (!from || !to || from === to) return [];
    return [{ ...link, x1: from.x, y1: from.y, x2: to.x, y2: to.y }];
  });

  return {
    width: PATH_MAP_WIDTH,
    height: PATH_MAP_HEIGHT,
    nodes: [...placed.values()],
    links,
  };
}
