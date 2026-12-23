import { describe, expect, test } from 'bun:test';
import { findHubs, groupRecords } from '../src/ui/lib/graph-groups';
import { layoutGraph } from '../src/ui/lib/graph-layout';
import type { Graph } from '../src/ui/types';

const projects = new Set(['projects']);

/** One person linked to 40 projects and to one note of each. The last 15 projects have nothing else. */
function around(person: boolean): Graph {
  const nodes: Omit<Graph['nodes'][number], 'degree'>[] = [];
  const edges: Graph['edges'] = [];
  const add = (id: string, collectionId: string) => nodes.push({ id, collectionId, title: `Title ${id}` });
  if (person) add('person', 'contacts');
  for (let p = 0; p < 40; p++) {
    add(`p${p}`, 'projects');
    for (let i = 0; p < 25 && i < 8; i++) {
      add(`n${p}-${i}`, 'notes');
      edges.push({ source: `n${p}-${i}`, target: `p${p}`, field: 'body' });
    }
    if (person) edges.push({ source: 'person', target: `p${p}`, field: 'direct' }, { source: 'person', target: p < 25 ? `n${p}-0` : `n${p - 25}-1`, field: 'direct' });
  }
  const degree = new Map<string, number>();
  for (const { source, target } of edges) for (const id of [source, target]) degree.set(id, (degree.get(id) ?? 0) + 1);
  return { nodes: nodes.map((node) => ({ ...node, degree: degree.get(node.id) ?? 0 })), edges, truncated: false };
}
const members = (groups: ReturnType<typeof groupRecords>) => new Map(groups.map((group) => [group.anchor.id, group.members.map((node) => node.id).sort()]));

describe('hubs', () => {
  const graph = around(true);

  test('a person with 80 links is a hub, and a project with many notes is not', () => {
    expect([...findHubs(graph.nodes, graph.edges, projects)]).toEqual(['person']);
    expect(findHubs(around(false).nodes, around(false).edges, projects).size).toBe(0);
  });

  test('without the rule unrelated projects end up in one group; with it each keeps its own', () => {
    const before = members(groupRecords(graph.nodes, graph.edges, projects, new Set()));
    expect(Math.max(...[...before.values()].map((ids) => ids.filter((id) => id.startsWith('p') && id !== 'person').length))).toBeGreaterThan(10);

    const after = members(groupRecords(graph.nodes, graph.edges, projects));
    expect(after.size).toBe(41);
    expect(after.get('person')).toEqual(['person']);
    for (let p = 0; p < 40; p++) expect(after.get(`p${p}`)).toEqual([...Array.from({ length: p < 25 ? 8 : 0 }, (_, i) => `n${p}-${i}`), `p${p}`]);
  });

  test('the groups and places stay the same whatever the order of the records', () => {
    const turned = { ...graph, nodes: [...graph.nodes].reverse(), edges: [...graph.edges].reverse() };
    expect(members(groupRecords(turned.nodes, turned.edges, projects))).toEqual(members(groupRecords(graph.nodes, graph.edges, projects)));
    const places = (item: Graph) => new Map(layoutGraph(item, { linkedOnly: false, projects }).nodes.map(({ id, x, y }) => [id, [x, y]]).sort() as [string, number[]][]);
    expect(places(turned)).toEqual(places(graph));
  });

  test('records that link only to the hub gather around it, and a hub needs no projects', () => {
    const nodes = [...graph.nodes, { id: 'only', collectionId: 'notes', title: 'Only', degree: 1 }];
    const edges = [...graph.edges, { source: 'only', target: 'person', field: 'direct' }];
    expect(members(groupRecords(nodes, edges, projects)).get('person')).toEqual(['only', 'person']);
    const plain = around(true);
    const linked = { nodes: plain.nodes.filter((node) => !/^p(2[5-9]|3\d)$/.test(node.id)), edges: plain.edges.filter(({ source, target }) => ![source, target].some((id) => /^p(2[5-9]|3\d)$/.test(id))) };
    expect([...findHubs(linked.nodes, linked.edges, new Set())]).toContain('person');
  });

  test('a record whose neighbours have nothing else is the middle of its own group, not a hub', () => {
    const star = Array.from({ length: 30 }, (_, i) => ({ id: `s${i}`, collectionId: 'notes', title: `S${i}`, degree: 1 }));
    const nodes = [{ id: 'middle', collectionId: 'contacts', title: 'Middle', degree: 30 }, ...star];
    expect(findHubs(nodes, star.map(({ id }) => ({ source: 'middle', target: id })), projects).size).toBe(0);
  });
});
