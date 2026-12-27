import { useMemo } from 'react';
import type { useI18n } from '../../i18n';
import type { GraphContent, GraphNode } from '../../lib/graph-layout';
import { mostLinked, unlinked } from '../../lib/graph-path';
import type { WholeGraph } from './calls';
import type { DirectLink } from './details';
import { usePast } from './past';

type Translate = ReturnType<typeof useI18n>['t'];

export const FEW_IDEAS = 5;

/** The direct links of one record, seen from it. */
export const directOf = (
  id: string,
  { direct, graph }: WholeGraph
): DirectLink[] => {
  const byId = new Map(graph.nodes.map((node) => [node.id, node]));
  return direct.flatMap(({ id: key, source, target, label }) => {
    if (source === target || (source !== id && target !== id)) return [];
    const record = byId.get(source === id ? target : source);
    return record ? [{ key, label, record }] : [];
  });
};

/** The person's own record says so wherever its name is written. */
export const withYou = (
  whole: WholeGraph,
  you: string | undefined,
  nameFor: (title: string) => string
): WholeGraph => {
  if (!whole.graph.nodes.some(({ id }) => id === you)) return whole;
  const nodes = whole.graph.nodes.map((node) =>
    node.id === you ? { ...node, title: nameFor(node.title.trim()) } : node
  );
  return { ...whole, graph: { ...whole.graph, nodes } };
};

export function useMapRecords(
  read: WholeGraph,
  you: string | undefined,
  collection: string,
  t: Translate
) {
  const history = usePast(collection);
  // The present stays until the first moment of the past is there.
  const isLive = history.at === undefined || history.query.isPending;
  const frame = isLive ? undefined : history.query.data;
  const whole = useMemo(() => {
    const shown = frame
      ? {
          collections: read.collections,
          graph: { ...frame.graph, edges: frame.edges },
          direct: [],
        }
      : read;
    return withYou(shown, you, (name) =>
      name ? t('identity.youNamed', { name }) : t('identity.you')
    );
  }, [read, frame, you, t]);
  return { history, isLive, frame, whole };
}

export function useMapIdeas(
  shown: GraphContent,
  names: ReadonlyMap<string, string>,
  you: string | undefined,
  t: Translate
) {
  return useMemo(() => {
    const note = (node: GraphNode) => t('graph.links', { n: node.degree });
    const loose = unlinked(shown.nodes);
    return {
      loose: loose.length,
      sections: [
        {
          title: t('identity.you'),
          nodes: shown.nodes.filter(({ id }) => id === you),
          note,
        },
        {
          title: t('graph.mostLinked'),
          nodes: mostLinked(
            shown.nodes.filter(({ id }) => id !== you),
            FEW_IDEAS
          ),
          note,
        },
        {
          title: t('graph.noLinks'),
          nodes: loose.slice(0, FEW_IDEAS),
          note: (node: GraphNode) => names.get(node.collectionId),
        },
      ],
    };
  }, [shown, names, you, t]);
}

/** What changed last at that time. The past lists it first, the present has the time of each. */
export function latestTitles(graph: WholeGraph['graph'], historical: boolean) {
  const nodes = historical
    ? graph.nodes
    : [...graph.nodes].sort(
        (a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0)
      );
  return nodes
    .map(({ title }) => title.trim())
    .filter(Boolean)
    .slice(0, 4);
}
