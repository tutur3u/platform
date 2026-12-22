import { describe, expect, test } from 'bun:test';
import { layoutGraph } from '../src/ui/lib/graph-layout';
import { SUGGESTION_LIMITS, suggestConnections, titleWords } from '../src/ui/lib/graph-suggestions';
import type { Graph } from '../src/ui/types';

const unlinked: Graph = {
  nodes: [
    { id: 'a', collectionId: 'c1', title: 'Quarterly revenue review', degree: 0 },
    { id: 'b', collectionId: 'c1', title: 'Revenue forecast', degree: 0 },
    { id: 'c', collectionId: 'c2', title: 'Hiring plan', degree: 0 },
    { id: 'd', collectionId: 'c2', title: 'Hiring budget and the plan', degree: 0 },
    { id: 'e', collectionId: 'c2', title: 'Office move', degree: 0 },
  ],
  edges: [],
  truncated: false,
};

describe('graph suggestions', () => {
  test('title words are distinctive, lower case and Unicode aware', () => {
    expect(titleWords('The Plan and THE plan, v2 2026')).toEqual(['plan', '2026']);
    expect(titleWords('Kế hoạch tuyển dụng của nhóm')).toEqual(['hoạch', 'tuyển', 'dụng', 'nhóm']);
  });

  test('every record shows without links, and suggestions join records that share title words', () => {
    expect(layoutGraph(unlinked, { linkedOnly: false }).nodes).toHaveLength(5);
    const suggested = suggestConnections(unlinked);
    expect(suggested.map((edge) => `${edge.source}-${edge.target}`).sort()).toEqual(['a-b', 'c-d']);
    expect(suggested.find((edge) => edge.source === 'c')?.words).toEqual(['hiring', 'plan']);
    expect(suggestConnections(unlinked)).toEqual(suggested);
    const layout = layoutGraph(unlinked, { linkedOnly: false, suggestions: suggested });
    expect(layout.edges).toEqual([]);
    expect(layout.suggested.map((edge) => `${edge.source.id}-${edge.target.id}`).sort()).toEqual(['a-b', 'c-d']);
  });

  test('saved links are never suggested again and hidden records get no suggestion lines', () => {
    const graph: Graph = { ...unlinked, edges: [{ source: 'b', target: 'a', field: 'body' }] };
    expect(suggestConnections(graph).map((edge) => `${edge.source}-${edge.target}`)).toEqual(['c-d']);
    const linkedOnly = layoutGraph(
      { ...graph, nodes: graph.nodes.map((node) => ({ ...node, degree: node.id === 'a' || node.id === 'b' ? 1 : 0 })) },
      { linkedOnly: true, suggestions: suggestConnections(graph) }
    );
    expect(linkedOnly.suggested).toEqual([]);
  });

  test('suggestions are bounded per record and in total, and common words suggest nothing', () => {
    const nodes = Array.from({ length: 400 }, (_, index) => ({
      id: `n${String(index).padStart(3, '0')}`,
      collectionId: 'c1',
      title: `Common topic${Math.floor(index / 8)} item${index}`,
      degree: 0,
    }));
    const suggested = suggestConnections({ nodes, edges: [] });
    expect(suggested.length).toBeLessThanOrEqual(SUGGESTION_LIMITS.total);
    const per = new Map<string, number>();
    for (const edge of suggested) {
      per.set(edge.source, (per.get(edge.source) ?? 0) + 1);
      per.set(edge.target, (per.get(edge.target) ?? 0) + 1);
      expect(edge.words).not.toContain('common');
    }
    expect(Math.max(...per.values())).toBeLessThanOrEqual(SUGGESTION_LIMITS.perNode);
    expect(suggestConnections({ nodes: nodes.slice(0, 1), edges: [] })).toEqual([]);
  });
});
