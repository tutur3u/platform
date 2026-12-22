import { describe, expect, test } from 'bun:test';
import { ApiError, apiStream } from '../src/ui/api';
import { collectionTone, layoutGraph, nodeRadius } from '../src/ui/lib/graph-layout';
import { convertRecord } from '../src/ui/lib/records';
import type { Field, Graph } from '../src/ui/types';

const graph: Graph = {
  nodes: [
    { id: 'a', collectionId: 'c1', title: 'Alpha', degree: 2 },
    { id: 'b', collectionId: 'c1', title: 'Beta', degree: 1 },
    { id: 'c', collectionId: 'c2', title: 'Gamma', degree: 1 },
    { id: 'd', collectionId: 'c2', title: 'Lonely', degree: 0 },
  ],
  edges: [
    { source: 'a', target: 'b', field: 'body' },
    { source: 'a', target: 'c', field: 'owners' },
    { source: 'a', target: 'gone', field: 'body' },
  ],
  truncated: false,
};

describe('graph layout', () => {
  test('is the same on every run and keeps only edges between shown nodes', () => {
    const first = layoutGraph(graph, { linkedOnly: false });
    const second = layoutGraph(graph, { linkedOnly: false });
    expect(first.nodes.map(({ x, y }) => [x, y])).toEqual(second.nodes.map(({ x, y }) => [x, y]));
    expect(first.nodes).toHaveLength(4);
    expect(first.edges.map((edge) => `${edge.source.id}>${edge.target.id}`)).toEqual(['a>b', 'a>c']);
    for (const node of first.nodes) {
      expect(Number.isFinite(node.x) && Number.isFinite(node.y)).toBe(true);
      expect(node.x - node.r).toBeGreaterThanOrEqual(first.bounds.x);
      expect(node.y + node.r).toBeLessThanOrEqual(first.bounds.y + first.bounds.height);
    }
  });

  test('linked only leaves out records without links', () => {
    expect(layoutGraph(graph, { linkedOnly: true }).nodes.map((node) => node.id)).toEqual(['a', 'b', 'c']);
    expect(layoutGraph({ nodes: [], edges: [], truncated: false }, { linkedOnly: true }).nodes).toEqual([]);
  });

  test('hubs are larger, within a bound, and collections take chart tokens in order', () => {
    expect(nodeRadius(0)).toBeLessThan(nodeRadius(4));
    expect(nodeRadius(10_000)).toBe(14);
    expect(collectionTone(['c1', 'c2'], 'c2')).toBe('var(--chart-2)');
    expect(collectionTone(['a', 'b', 'c', 'd', 'e', 'f'], 'f')).toBe('var(--chart-1)');
    expect(collectionTone([], 'x')).toBe('var(--chart-1)');
  });
});

describe('import onto relation fields', () => {
  const from: Field[] = [{ key: 'owners', label: 'owners', type: 'longtext' }];
  const to: Field[] = [
    { key: 'title', label: 'Title', type: 'text' },
    { key: 'owners', label: 'Owners', type: 'relation', target: 'team' },
  ];
  test('text is passed on as distinct names for the server to match, only when asked', () => {
    const mapping = { title: null, owners: 'owners' };
    expect(convertRecord({ owners: ' Ada; Grace , Ada,' }, from, to, mapping, { relationText: true }).owners).toBe('Ada,Grace');
    expect(convertRecord({ owners: ' ; ' }, from, to, mapping, { relationText: true }).owners).toBeNull();
    expect(convertRecord({ owners: 'Ada' }, from, to, mapping).owners).toBeNull();
  });
});

describe('reading a streamed reply', () => {
  const serve = (chunks: string[]) =>
    (async () =>
      new Response(
        new ReadableStream({
          start(controller) {
            for (const chunk of chunks) controller.enqueue(new TextEncoder().encode(chunk));
            controller.close();
          },
        }),
        { headers: { 'content-type': 'application/x-ndjson' } }
      )) as unknown as typeof fetch;

  test('events split across chunks arrive whole and in order', async () => {
    const fetch = serve(['{"type":"started","total":2}\n{"type":"rec', 'ord","index":0,"data":{"t":"a"}}\n', '{"type":"done","received":1,"skipped":0}']);
    const events: { type: string }[] = [];
    await apiStream('/x', { body: {}, fetch, onEvent: (event) => events.push(event) });
    expect(events.map((event) => event.type)).toEqual(['started', 'record', 'done']);
  });

  test('an error event ends the stream with its code; a refused request throws its code', async () => {
    const fetch = serve(['{"type":"started","total":2}\n{"type":"error","code":"provider_timeout"}\n']);
    const failed = await apiStream('/x', { body: {}, fetch, onEvent: () => undefined }).catch((error: unknown) => error);
    expect(failed).toBeInstanceOf(ApiError);
    expect((failed as ApiError).code).toBe('provider_timeout');

    const refused = (async () => Response.json({ error: 'generation_busy' }, { status: 409 })) as unknown as typeof fetch;
    const busy = await apiStream('/x', { body: {}, fetch: refused, onEvent: () => undefined }).catch((error: unknown) => error);
    expect((busy as ApiError).code).toBe('generation_busy');
  });
});
