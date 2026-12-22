import { describe, expect, test } from 'bun:test';
import { layoutGraph } from '../src/ui/lib/graph-layout';
import { constrain, HOME, packAreas, projectAreas, projectEdges, shortLabel, visiblePath, zoomAt } from '../src/ui/lib/graph-projection';
import type { Graph } from '../src/ui/types';

function sample(): Graph {
  const topics = ['Maple archive', 'River maps', 'Lunar mission', 'Vườn cây', 'Cloud survey'];
  return {
    nodes: topics.flatMap((topic, i) => Array.from({ length: 10 }, (_, j) => ({
      id: String(i * 10 + j), collectionId: 'notes', title: topic + ' ' + j, degree: 0,
    }))),
    edges: [], truncated: false,
  };
}

describe('graph areas', () => {
  test('summarizes an unlinked graph by repeated phrases without creating any relationships', () => {
    const graph = sample();
    const layout = layoutGraph(graph, { linkedOnly: false });
    const summary = layout.areas.children.map((item) => [item.topic, item.members.length]);
    expect(summary).toEqual([
      ['Cloud survey', 10], ['Lunar mission', 10], ['Maple archive', 10], ['River maps', 10], ['Vườn cây', 10],
    ]);
    expect(layout.edges).toEqual([]);
    expect(layout.suggested).toEqual([]);
    const reverse = layoutGraph({ ...graph, nodes: [...graph.nodes].reverse() }, { linkedOnly: false });
    expect(reverse.areas).toEqual(layout.areas);
  });

  test('saves no hidden titles, endpoints or synthetic rows in the filtered hierarchy', () => {
    const nodes = [
      { id: 'a', title: 'Shared idea', degree: 1, collectionId: 'notes' },
      { id: 'b', title: 'Shared topic', degree: 1, collectionId: 'notes' },
      { id: 'c', title: 'Secret unlinked', degree: 0, collectionId: 'notes' },
      { id: 'd', title: 'Secret sample', degree: 1, collectionId: 'notes', synthetic: true },
      { id: 'e', title: 'Secret hidden', degree: 1, collectionId: 'notes', hidden: true },
    ];
    const graph = { nodes, edges: [{ source: 'a', target: 'b', field: '~confirmed' }], truncated: false };
    const layout = layoutGraph(graph, { linkedOnly: true, suggestions: [
      { source: 'a', target: 'd', words: ['Secret'] }, { source: 'c', target: 'e', words: ['Secret'] },
    ] });
    expect(layout.nodes.map((node) => node.id)).toEqual(['a', 'b']);
    expect(layout.areas.links).toBe(1);
    expect(layout.areas.suggestions).toBe(0);
    expect(JSON.stringify(layout)).not.toContain('Secret');
  });

  test('reuses a snapshot but invalidates it on edits, filters, suggestions and graph replacement', () => {
    const graph = sample();
    const layout = layoutGraph(graph, { linkedOnly: false });
    expect(layoutGraph(graph, { linkedOnly: false })).toBe(layout);
    expect(layoutGraph({ ...graph }, { linkedOnly: false })).not.toBe(layout);
    expect(layoutGraph(graph, { linkedOnly: true }).nodes).toEqual([]);
    const proposed = [{ source: '0', target: '49', words: ['maple'] }];
    const suggested = layoutGraph(graph, { linkedOnly: false, suggestions: proposed });
    expect(suggested.areas.children.some((area) => area.suggestions === 1)).toBe(true);
    expect(suggested.edges).toEqual([]);
    expect(layoutGraph(graph, { linkedOnly: false })).toBe(layout);
    graph.nodes[0]!.title = 'Revised';
    expect(layoutGraph(graph, { linkedOnly: false }).nodes[0]!.title).toBe('Revised');
    expect(layout.nodes[0]!.title).toBe('Maple archive 0');
  });

  test('keeps every record reachable through nested groups at narrow and wide sizes', () => {
    const layout = layoutGraph(sample(), { linkedOnly: false });
    for (const [width, height] of [[320, 328], [1100, 530]] as const) {
      const { tree, maxZoom } = packAreas(layout.areas, width, height);
      const overview = projectAreas(tree, HOME, width, height);
      expect(overview.markers).toHaveLength(5);
      expect(overview.owner.size).toBe(50);
      for (const node of layout.nodes) {
        let current = overview.owner.get(node.id)!;
        let depth = 0;
        while (current.region.children.length && depth < 5) {
          const { x, y, fit } = current.region;
          const camera = constrain({ x, y, zoom: fit }, maxZoom);
          const frame = projectAreas(tree, camera, width, height);
          current = frame.owner.get(node.id)!;
          expect(frame.markers).toContain(current);
          depth++;
        }
        expect(depth).toBeGreaterThan(0);
        expect(current.region.area.members).toEqual([node]);
      }
    }
  });

  test('projects changes within groups, then restores each original direct edge on drill', () => {
    const graph = sample();
    graph.edges = [{ source: '0', target: '1', field: '~cites' }, { source: '1', target: '0', field: 'notes' }];
    const layout = layoutGraph(graph, { linkedOnly: false });
    const { tree, maxZoom } = packAreas(layout.areas, 900, 510);
    const frame = projectAreas(tree, HOME, 900, 510);
    const group = frame.owner.get('0')!;
    const summary = projectEdges(layout.edges, frame, (edge) => edge.field === '~cites' ? 'added' : 'removed');
    expect(summary.lines).toEqual([]);
    expect(summary.internal.get(group)).toEqual({ added: 1, removed: 1 });
    const a = projectAreas(tree, { ...HOME, zoom: maxZoom }, 900, 510).owner.get('0')!;
    const zoomed = projectAreas(tree, constrain({ x: a.region.x, y: a.region.y, zoom: maxZoom }, maxZoom), 900, 510);
    expect(projectEdges(layout.edges, zoomed).lines.map((line) => line.edge.field)).toEqual(['~cites', 'notes']);
  });

  test('anchors zoom, recovers from empty space and truncates a long label without splitting a code point', () => {
    expect(zoomAt(HOME, 2, 4, 0.25, 0.75)).toEqual({ x: 0.375, y: 0.625, zoom: 2 });
    expect(zoomAt({ x: 0.4, y: 0.4, zoom: 2 }, 0.1, 4)).toEqual(HOME);
    const graph = sample();
    graph.nodes = graph.nodes.slice(0, 2);
    const layout = layoutGraph(graph, { linkedOnly: false });
    const { tree } = packAreas(layout.areas, 800, 400);
    const empty = projectAreas(tree, { ...HOME, zoom: 4 }, 800, 400);
    expect(empty.snap).toBeDefined();
    expect(projectAreas(tree, empty.snap!, 800, 400).markers.length).toBeGreaterThan(0);
    expect(shortLabel('𠀋'.repeat(100), 60, 12)).toBe('𠀋𠀋𠀋…');
  });
});

test('wikilinks with different labels keep their own changes in a collapsed area', () => {
  const graph = sample();
  const link = { source: '0', target: '1', field: 'body' };
  const edges = [
    { ...link, label: 'Foo', state: 'added' as const },
    { ...link, label: 'foo', state: 'removed' as const },
  ];
  graph.edges = edges;
  const layout = layoutGraph(graph, { linkedOnly: false });
  const { tree } = packAreas(layout.areas, 1000, 600);
  const projection = projectAreas(tree, HOME, 1000, 600);
  const saved = projectEdges(layout.edges, projection, (edge) => edge.state);
  expect([...saved.internal.values()]).toEqual([{ added: 1, removed: 1 }]);
  graph.edges[0] = link;
  const revised = layoutGraph(graph, { linkedOnly: false });
  expect(revised.edges.map((edge) => edge.state)).toEqual([undefined, 'removed']);
});

test('all camera controls clear stale area names when moving out of the area', () => {
  const { tree } = packAreas(layoutGraph(sample(), { linkedOnly: false }).areas, 1000, 600);
  const [a, b] = tree.children;
  const path = [{ key: a!.key, fit: a!.fit }];
  const camera = { x: a!.x, y: a!.y, zoom: a!.fit * 1.4 };
  expect(visiblePath(tree, camera, path)).toBe(path);
  expect(visiblePath(tree, zoomAt(camera, 1 / 1.6, 10), path)).toEqual([]);
  expect(visiblePath(tree, { ...camera, x: b!.x, y: b!.y }, path)).toEqual([]);
});

test('retains nested edge areas at the closest reachable camera position', () => {
  const { tree, maxZoom } = packAreas(layoutGraph(sample(), { linkedOnly: false }).areas, 1100, 400);
  const area = tree.children[0]!;
  const group = area.children[0]!;
  expect(group.children.length).toBeGreaterThan(0);
  const path = [area, group].map(({ key, fit }) => ({ key, fit }));
  const camera = constrain({ x: group.x, y: group.y, zoom: group.fit }, maxZoom);
  expect(camera.x).toBeGreaterThan(group.x + group.width / 2);
  expect(visiblePath(tree, camera, path)).toBe(path);
  expect(visiblePath(tree, { ...camera, x: 0.25 }, path)).toEqual(path.slice(0, 1));
  expect(visiblePath(tree, { ...camera, x: 0.75 }, path)).toEqual([]);
});
