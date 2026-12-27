import { useQuery } from '@tanstack/react-query';
import { Waypoints } from '@tuturuuu/icons/lucide';
import { lazy, Suspense, useMemo } from 'react';
import type { ChatTurn } from '../../chat/types';
import type { AskSource } from '../../generate/ask-context';
import { useGraphMap } from '../graph-ask';
import { useI18n } from '../i18n';
import { relationshipEdgesQuery } from '../learning-api';
import { aboutLinks, linkedTogether } from '../lib/cited-links';
import { graphQuery } from '../queries';
import { ArtifactFrame } from './artifact-frame';
import { splitQuestion } from './conversation-text';

// The map is large, and most answers never show one.
const Map = lazy(() => import('./answer-graph-map'));

/**
 * A small map under an answer whose records are linked with each other. On the Graph page the map itself shows them.
 * It starts as a line, and open only where the question is about connections.
 */
export function AnswerGraph({ turn, threadId, onOpen }: {
  turn: ChatTurn;
  threadId: string;
  onOpen: (source: AskSource) => void;
}) {
  const { t } = useI18n();
  const map = useGraphMap();
  const enough = !map && turn.sources.length > 2;
  const whole = useQuery({ ...graphQuery(), enabled: enough }).data;
  const direct = useQuery({ ...relationshipEdgesQuery(), enabled: enough }).data;
  const ids = useMemo(() => new Set(turn.sources.map(({ id }) => id)), [turn.sources]);
  // A graph too large to be read whole can leave some of them out, so they are asked for by name.
  const cut = Boolean(enough && whole?.truncated && turn.sources.some(({ id }) => !whole.nodes.some((node) => node.id === id)));
  const rest = useQuery({ ...graphQuery(undefined, [...ids].join()), enabled: cut }).data;
  const graph = cut ? rest : whole;
  const found = useMemo(() => {
    if (!enough || !graph || !direct) return undefined;
    const edges = [...graph.edges, ...direct.edges];
    if (!linkedTogether(ids, edges)) return undefined;
    return { n: graph.nodes.filter((node) => ids.has(node.id)).length, open: aboutLinks(splitQuestion(turn.question).text, turn.sources, edges) };
  }, [enough, graph, direct, ids, turn.question, turn.sources]);
  if (!found) return null;
  return (
    <ArtifactFrame id="map" icon={Waypoints} title={t('graph.answerMap', { n: found.n })} start={found.open ? 'open' : 'closed'}>
      {(full, leave) => <Suspense fallback={<div className="h-[17.625rem]" />}><Map sources={turn.sources} threadId={threadId} turnId={turn.id} full={full} onLeave={leave} onOpen={onOpen} /></Suspense>}
    </ArtifactFrame>
  );
}
