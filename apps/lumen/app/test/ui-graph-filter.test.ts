import { describe, expect, test } from 'bun:test';
import { parseTags } from '../src/db/links';
import {
  asDay, countFilters, dayOf, filterChoices, filterRecords, findRecords, type GraphFilter, NO_FILTER, onlyType, recordsWithin, toggle, toggleType,
} from '../src/ui/lib/graph-filter';
import { graphContent, layoutGraph, showPart } from '../src/ui/lib/graph-layout';
import type { Graph } from '../src/ui/types';

const projects = new Set(['projects']);
const node = (id: string, collectionId: string, degree: number, more: Partial<Graph['nodes'][number]> = {}) => ({ id, collectionId, title: id, degree, ...more });
const graph: Graph = {
  nodes: [
    node('p1', 'projects', 3, { status: 'active', title: 'Dự án vườn' }), node('p2', 'projects', 1, { title: 'Garden' }),
    node('n1', 'notes', 2, { tags: ['Design', 'budget'], updatedAt: new Date(2026, 11, 1, 23).getTime(), title: 'The garden plan' }),
    node('n2', 'notes', 1, { tags: ['design'], updatedAt: new Date(2026, 11, 20).getTime() }),
    node('t1', 'tasks', 2, { status: 'todo', date: '2027-01-05' }), node('x', 'notes', 0, { title: 'Vegarden' }),
  ],
  edges: [
    { source: 'n1', target: 'p1', field: 'body' }, { source: 'n2', target: 'p1', field: 'body' },
    { source: 't1', target: 'p1', field: '~supports' }, { source: 'n1', target: 't1', field: '~supports' }, { source: 't1', target: 'p2', field: 'project' },
  ],
  truncated: false,
};
const content = graphContent(graph, false);
const labelOf = ({ field }: { field: string }) => field;
const left = (filter: Partial<GraphFilter>) => [...filterRecords(content, { ...NO_FILTER, ...filter }, projects, labelOf) ?? ['everything']].sort();

describe('graph filters', () => {
  test('choices of one kind add up and the kinds narrow each other', () => {
    expect(left({})).toEqual(['everything']);
    expect(left({ types: ['tasks', 'projects'] })).toEqual(['p1', 'p2', 't1']);
    expect(left({ tags: ['design'] })).toEqual(['n1', 'n2']);
    expect(left({ tags: ['design'], projects: ['p2'] })).toEqual([]);
    expect(left({ projects: ['p1'] })).toEqual(['n1', 'n2', 'p1', 't1']);
    expect(left({ statuses: ['todo', 'active'] })).toEqual(['p1', 't1']);
  });

  test('a date is the record’s own or its last edit, with both ends included', () => {
    expect(dayOf(content.nodes[2]!)).toBe('2026-12-01');
    expect(asDay(new Date(2026, 0, 2))).toBe('2026-01-02');
    expect(left({ from: '2026-12-01', to: '2026-12-20' })).toEqual(['n1', 'n2']);
    expect(left({ from: '2026-12-21' })).toEqual(['t1']);
  });

  test('a link label leaves only the records those links join', () => {
    expect(left({ links: ['~supports'] })).toEqual(['n1', 'p1', 't1']);
    expect(left({ links: ['~supports'], types: ['notes'] })).toEqual([]);
  });

  test('only what the data has is offered, and tags count whatever their case', () => {
    const choices = filterChoices(content, projects, labelOf);
    expect(choices.tags).toEqual([{ value: 'design', count: 2 }, { value: 'budget', count: 1 }]);
    expect(choices.projects).toEqual([{ value: 'p1', count: 3 }, { value: 'p2', count: 1 }]);
    expect(choices.days).toEqual({ first: '2026-12-01', last: '2027-01-05' });
    const plain = filterChoices(graphContent({ nodes: [node('a', 'notes', 0), node('b', 'notes', 0)], edges: [], truncated: false }, false), projects, labelOf);
    expect(plain).toEqual({ types: [], projects: [], tags: [], statuses: [], links: [] });
  });

  test('switching on and off, and counting', () => {
    const on = toggle(toggle(NO_FILTER, 'types', 'notes'), 'tags', 'a');
    expect(countFilters({ ...on, from: '2026-01-01', to: '2026-01-02', linkedOnly: true })).toBe(4);
    expect(toggle(toggle(on, 'types', 'notes'), 'tags', 'a')).toEqual(NO_FILTER);
  });

  test('a filtered picture keeps every point in place and drops empty groups', () => {
    const whole = layoutGraph(graph, { linkedOnly: false, projects });
    const part = showPart(whole, { nodes: new Set(['n1', 'p1', 't1']), edge: (edge) => edge.field === '~supports' });
    expect(part.edges).toHaveLength(2);
    expect(part.loose).toBeUndefined();
    expect(part.groups.every((group) => group.members.length > 0 && group.members.every((item) => part.groupOf.get(item.id) === group))).toBe(true);
    for (const item of part.nodes) expect(whole.nodes).toContain(item);
    expect(part.bounds.width).toBeLessThanOrEqual(whole.bounds.width);
    expect(showPart(whole, { nodes: new Set() })).toMatchObject({ nodes: [], groups: [], edges: [] });
  });
});

test('search ignores case and accents, and puts the start of a title first', () => {
  expect(findRecords(content.nodes, 'GARDEN').map((item) => item.id)).toEqual(['p2', 'n1', 'x']);
  expect(findRecords(content.nodes, ' du an VUON ').map((item) => item.id)).toEqual(['p1']);
  expect(findRecords(content.nodes, '  ')).toEqual([]);
});

test('focus reaches as far as the steps say, in both directions of a link', () => {
  expect([...recordsWithin('n2', 1, content.edges)].sort()).toEqual(['n2', 'p1']);
  expect([...recordsWithin('n2', 2, content.edges)].sort()).toEqual(['n1', 'n2', 'p1', 't1']);
  expect([...recordsWithin('n2', 3, content.edges)].sort()).toEqual(['n1', 'n2', 'p1', 'p2', 't1']);
  expect([...recordsWithin('x', 3, content.edges)]).toEqual(['x']);
});

test('tags are split at commas, lines and hash signs, once each', () => {
  expect(parseTags('design, Budget;design\nngân sách')).toEqual(['design', 'Budget', 'ngân sách']);
  expect(parseTags('#field trip #sound,  , #')).toEqual(['field trip', 'sound']);
  expect(parseTags('C#, a#b')).toEqual(['C#', 'a#b']);
});

test('without links only is one filter, and leaves nothing that has a link', () => {
  expect(left({ looseOnly: true })).toEqual(content.nodes.filter((item) => !item.degree).map((item) => item.id).sort());
  expect(countFilters({ ...NO_FILTER, looseOnly: true })).toBe(1);
});

test('a type is hidden and shown again without losing the others, and one can stand alone', () => {
  const all = ['notes', 'tasks', 'people'];
  const hidden = toggleType(NO_FILTER, 'tasks', all);
  expect(hidden.types).toEqual(['notes', 'people']);
  expect(countFilters(hidden)).toBe(1);
  expect(toggleType(hidden, 'tasks', all)).toEqual(NO_FILTER);
  const only = onlyType(hidden, 'tasks');
  expect(only.types).toEqual(['tasks']);
  expect(onlyType(only, 'tasks').types).toEqual([]);
  expect(toggleType(only, 'notes', all).types).toEqual(['notes', 'tasks']);
  // Hiding the last one would leave an empty map, so everything comes back.
  expect(toggleType(only, 'tasks', all).types).toEqual([]);
  // A type that is out of sight just now keeps its place in the filter.
  expect(toggleType({ ...NO_FILTER, types: ['notes', 'gone'] }, 'people', all).types).toEqual(['notes', 'people', 'gone']);
});
