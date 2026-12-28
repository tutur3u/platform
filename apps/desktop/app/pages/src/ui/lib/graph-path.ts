import type { GraphContent, GraphNode } from './graph-layout';

type Edge = GraphContent['edges'][number];
export interface PathStep {
  node: GraphNode;
  /** The link that leads here from the record before; the first record has none. */
  edge?: Edge;
}

/**
 * The shortest way from one record to another, whichever way its links point. Of ways with equally many
 * steps it takes the one through records with fewer links, since those say more about the two ends.
 */
export function findPath(from: string, to: string, nodes: GraphNode[], edges: Edge[]): PathStep[] | null {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  if (from === to || !byId.has(from) || !byId.has(to)) return null;
  const near = new Map<string, { id: string; edge: Edge }[]>();
  const add = (a: string, b: string, edge: Edge) => { const list = near.get(a); if (list) list.push({ id: b, edge }); else near.set(a, [{ id: b, edge }]); };
  for (const edge of edges) {
    if (edge.source.id === edge.target.id) continue;
    add(edge.source.id, edge.target.id, edge);
    add(edge.target.id, edge.source.id, edge);
  }
  // How each record is best reached: `busy` adds up the links of the records on the way.
  const reached = new Map<string, { busy: number; before?: string; edge?: Edge }>([[from, { busy: 0 }]]);
  let layer = [from];
  while (layer.length && !reached.has(to)) {
    const next = new Map<string, { busy: number; before: string; edge: Edge }>();
    for (const id of layer) {
      const busy = reached.get(id)!.busy + (near.get(id)?.length ?? 0);
      for (const { id: other, edge } of near.get(id) ?? []) {
        if (reached.has(other)) continue;
        const best = next.get(other);
        if (!best || busy < best.busy || (busy === best.busy && id < best.before)) next.set(other, { busy, before: id, edge });
      }
    }
    for (const [id, way] of next) reached.set(id, way);
    layer = [...next.keys()];
  }
  if (!reached.has(to)) return null;
  const path: PathStep[] = [];
  for (let id: string | undefined = to; id; id = reached.get(id)!.before) path.unshift({ node: byId.get(id)!, edge: reached.get(id)!.edge });
  return path;
}

const byTitle = (a: GraphNode, b: GraphNode) => a.title < b.title ? -1 : a.title > b.title ? 1 : a.id < b.id ? -1 : 1;
/** The records with the most links, most first. One link is nothing special. */
export const mostLinked = (nodes: GraphNode[], count: number) =>
  nodes.filter((node) => node.degree > 1).sort((a, b) => b.degree - a.degree || byTitle(a, b)).slice(0, count);
/** The records without links, the ones changed last first. */
export const unlinked = (nodes: GraphNode[]) =>
  nodes.filter((node) => !node.degree).sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0) || byTitle(a, b));
