import type { Graph } from '../types';

/** Direct links ride in the graph's edges with a field that no record field can have. */
export const DIRECT_FIELD = '~';

export interface DirectEdge {
  id: string;
  source: string;
  target: string;
  label: string;
}

export const isDirectField = (field: string) => field.startsWith(DIRECT_FIELD);
export const directLabel = (field: string) => (isDirectField(field) ? field.slice(DIRECT_FIELD.length) : null);

/**
 * The graph with direct links added between the records it shows. Each counts toward its
 * records' degree, so "Linked only" keeps records joined only by a direct link.
 */
export function mergeDirectEdges(graph: Graph, direct: readonly DirectEdge[]): Graph {
  if (!direct.length) return graph;
  const ids = new Set(graph.nodes.map((node) => node.id));
  const added = direct.filter((edge) => edge.source !== edge.target && ids.has(edge.source) && ids.has(edge.target));
  if (!added.length) return graph;
  const extra = new Map<string, number>();
  for (const edge of added) {
    extra.set(edge.source, (extra.get(edge.source) ?? 0) + 1);
    extra.set(edge.target, (extra.get(edge.target) ?? 0) + 1);
  }
  return {
    ...graph,
    nodes: graph.nodes.map((node) => (extra.has(node.id) ? { ...node, degree: node.degree + (extra.get(node.id) ?? 0) } : node)),
    edges: [...graph.edges, ...added.map((edge) => ({ source: edge.source, target: edge.target, field: `${DIRECT_FIELD}${edge.label}` }))],
  };
}
