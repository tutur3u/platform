import { useCallback, useMemo } from 'react';
import { useI18n } from '../i18n';
import type { Collection, Graph } from '../types';
import { isProjectName } from './graph-groups';
import type { GraphNode } from './graph-layout';
import { linkLooks, toneOrder } from './graph-marks';
import { directLabel } from './graph-relationships';

const NONE: Collection[] = [];

/** Colours, names and words of links, the same on every map. */
export function useGraphWords(collections: Collection[] = NONE) {
  const { t, collectionName, fieldLabel } = useI18n();
  const order = useMemo(() => toneOrder(collections), [collections]);
  const names = useMemo(() => new Map(collections.map((item) => [item.id, collectionName(item)])), [collections, collectionName]);
  const projects = useMemo(() => new Set([...names].filter(([, name]) => isProjectName(name)).map(([id]) => id)), [names]);
  const fieldName = useCallback((collectionId: string, key: string) => {
    const owner = collections.find((item) => item.id === collectionId);
    const field = owner?.fields.find((item) => item.key === key);
    return owner && field && field.type !== 'longtext' ? fieldLabel(owner, field) : t('net.mentions');
  }, [collections, fieldLabel, t]);
  const labelOf = useCallback(({ source, field }: { source: GraphNode; field: string }) =>
    directLabel(field) ?? fieldName(source.collectionId, field), [fieldName]);
  return { order, names, projects, fieldName, labelOf };
}

/** Every link carries its words and how they are drawn, so neither is looked up again for each frame. */
export function wordLinks(graph: Graph, labelOf: (edge: { source: GraphNode; field: string }) => string) {
  const byId = new Map(graph.nodes.map((node) => [node.id, node]));
  const labels = graph.edges.map((edge) => { const source = byId.get(edge.source); return source ? labelOf({ source, field: edge.field }) : ''; });
  const looks = linkLooks(labels);
  return { byId, looks, edges: graph.edges.map((edge, index) => ({ ...edge, words: labels[index]!, style: looks.get(labels[index]!)! })) };
}
