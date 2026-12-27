import type { Database } from 'bun:sqlite';
import type { Graph } from '../db/links';

export type HistoricalEdge = Graph['edges'][number] & { label: string; state?: 'added' | 'removed' };

export interface RelationshipFrame {
  start: number;
  at: number;
  baseline?: { at: number; ids: string[] };
  graph: Graph;
  edges: HistoricalEdge[];
}

type EdgeRow = Graph['edges'][number] & { label: string };

export class RelationshipHistory {
  constructor(private readonly db: Database) {}

  /** Only says when the history begins. */
  empty(start: number): RelationshipFrame {
    return { start, at: start, edges: [], graph: { nodes: [], edges: [], truncated: false } };
  }

  frame(start: number, at: number, since?: number, collectionId?: string, recordId?: string): RelationshipFrame {
    const nodes = this.nodes(at, collectionId);
    const baseline = since === undefined ? [] : this.nodes(since, collectionId);
    const visibleEdges = (time: number, rows: typeof nodes) => {
      const ids = new Set(rows.map((item) => item.id));
      return this.edges(time, recordId).filter((edge) => ids.has(edge.source) && ids.has(edge.target));
    };
    const after = visibleEdges(at, nodes);
    const before = since === undefined ? [] : visibleEdges(since, baseline);
    const key = (edge: EdgeRow) => JSON.stringify([edge.source, edge.target, edge.field, edge.label]);
    const current = new Set(after.map(key));
    const previous = new Set(before.map(key));
    const added = after.map((edge): HistoricalEdge => ({
      ...edge, state: since === undefined || previous.has(key(edge)) ? undefined : 'added',
    }));
    const removed = before.filter((edge) => !current.has(key(edge))).map((edge): HistoricalEdge => ({ ...edge, state: 'removed' }));
    const all = [...added, ...removed];
    const incident = new Set(all.flatMap((edge) => [edge.source, edge.target]));
    const shown = recordId ? nodes.filter((node) => node.id === recordId || incident.has(node.id)) : nodes;
    const visible = new Set(shown.map((node) => node.id));
    const baselineIds: string[] = [];
    if (since !== undefined) {
      const historical = baseline.filter((node) => incident.has(node.id) && !visible.has(node.id));
      for (const node of historical) { shown.push(node); visible.add(node.id); baselineIds.push(node.id); }
    }
    const degree = new Map<string, number>();
    const edges = all.filter((edge) => visible.has(edge.source) && visible.has(edge.target));
    for (const edge of edges) {
      degree.set(edge.source, (degree.get(edge.source) ?? 0) + 1);
      degree.set(edge.target, (degree.get(edge.target) ?? 0) + 1);
    }
    return {
      start, at, edges,
      baseline: since !== undefined && baselineIds.length ? { at: since, ids: baselineIds } : undefined,
      graph: {
        nodes: shown.map((node) => ({ ...node, degree: degree.get(node.id) ?? 0 })),
        edges: edges.filter((edge) => edge.state !== 'removed'), truncated: nodes.length >= 3_000,
      },
    };
  }

  private edges(at: number, recordId?: string) {
    return this.db.query(`
      SELECT source_id AS source, target_id AS target, field, label FROM link_versions
      WHERE id IN (SELECT max(id) FROM link_versions WHERE ts <= ? GROUP BY source_id, target_id, field, label)
        AND active = 1 AND (? IS NULL OR source_id = ? OR target_id = ?)
      ORDER BY id DESC LIMIT 18000
    `).all(at, recordId ?? null, recordId ?? null, recordId ?? null) as EdgeRow[];
  }

  private nodes(at: number, collectionId?: string) {
    return this.db.query(`
      SELECT r.record_id AS id, r.collection_id AS collectionId,
        coalesce(CAST(json_extract(r.data, '$.' || json_extract(c.fields, '$[0].key')) AS TEXT), '') AS title
      FROM record_versions r JOIN collection_versions c ON c.id = (
        SELECT id FROM collection_versions WHERE collection_id = r.collection_id AND ts <= ? ORDER BY id DESC LIMIT 1
      )
      WHERE r.id IN (
        SELECT max(id) FROM record_versions WHERE ts <= ? AND (? IS NULL OR collection_id = ?) GROUP BY record_id
      ) AND r.deleted = 0 AND c.deleted = 0 ORDER BY r.id DESC LIMIT 3000
    `).all(at, at, collectionId ?? null, collectionId ?? null) as Omit<Graph['nodes'][number], 'degree'>[];
  }
}
