import { buildAreas, type GraphArea } from './graph-areas';
import { packAreas, type Region } from './graph-projection';
import type { Graph } from '../types';
import type { SuggestedEdge } from './graph-suggestions';

export interface PlacedNode {
  id: string;
  collectionId: string;
  title: string;
  degree: number;
  x: number;
  y: number;
  r: number;
}

type Comparison = { state?: 'added' | 'removed' };

export interface GraphLayout {
  areas: GraphArea;
  nodes: PlacedNode[];
  edges: ({ source: PlacedNode; target: PlacedNode; field: string } & Comparison)[];
  /** Proposed connections between shown records, drawn apart from saved links. */
  suggested: { source: PlacedNode; target: PlacedNode; words: string[] }[];
  /** The box around every node, with room for labels. */
  bounds: { x: number; y: number; width: number; height: number };
}

/** A node's radius grows with its links, slowly, so hubs stand out without hiding others. */
export const nodeRadius = (degree: number) => 4 + Math.min(10, Math.sqrt(degree) * 2.5);

// A snapshot belongs to its query result. Releasing that object also releases its layouts.
// Keep only the latest combination for each filter and suggestion mode.
const layouts = new WeakMap<Graph, Map<number, { signature: string; layout: GraphLayout }>>();

export function layoutGraph(graph: Graph, options: { linkedOnly: boolean; suggestions?: SuggestedEdge[] }): GraphLayout {
  const kept = graph.nodes.filter((node) =>
    (!options.linkedOnly || node.degree > 0) &&
    !('hidden' in node && node.hidden) && !('synthetic' in node && node.synthetic)
  );
  const ids = new Set(kept.map((node) => node.id));
  const shown = (edge: { source: string; target: string }) =>
    edge.source !== edge.target && ids.has(edge.source) && ids.has(edge.target);
  const links: (Graph['edges'][number] & Comparison)[] = graph.edges.filter(shown);
  const proposed = (options.suggestions ?? []).filter(shown);
  const signature = JSON.stringify([
    kept.map(({ id, collectionId, title, degree }) => [id, collectionId, title, degree]),
    links.map(({ source, target, field, state }) => [source, target, field, state]),
    proposed.map(({ source, target, words }) => [source, target, words]),
  ]);
  const cache = layouts.get(graph) ?? new Map<number, { signature: string; layout: GraphLayout }>();
  const mode = Number(options.linkedOnly) * 2 + Number(Boolean(options.suggestions));
  const hit = cache.get(mode);
  if (hit?.signature === signature) return hit.layout;

  const nodes = kept.map(({ id, collectionId, title, degree }) =>
    ({ id, collectionId, title, degree, x: 0, y: 0, r: nodeRadius(degree) }));
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const areas = buildAreas(nodes, links, proposed);
  // Keep world coordinates for consumers outside the responsive canvas.
  const width = Math.max(360, Math.ceil(Math.sqrt(nodes.length)) * 160);
  const height = width * 0.75;
  function position(region: Region) {
    if (region.children.length) region.children.forEach(position);
    else if (region.area.members[0]) {
      const node = region.area.members[0];
      node.x = region.x * width;
      node.y = region.y * height;
    }
  }
  position(packAreas(areas, width, height).tree);
  const layout: GraphLayout = {
    nodes, areas,
    edges: links.map(({ source, target, field, state }) => ({ source: byId.get(source)!, target: byId.get(target)!, field, ...(state && { state }) })),
    suggested: proposed.map(({ source, target, words }) => ({
      source: byId.get(source)!, target: byId.get(target)!, words: [...words],
    })),
    bounds: { x: -60, y: -60, width: width + 120, height: height + 120 },
  };
  cache.set(mode, { signature, layout });
  layouts.set(graph, cache);
  return layout;
}

/** One of the design system's five chart tokens per collection, in sidebar order. */
export function collectionTone(collectionIds: string[], collectionId: string) {
  const index = collectionIds.indexOf(collectionId);
  return `var(--chart-${((index < 0 ? 0 : index) % 5) + 1})`;
}
