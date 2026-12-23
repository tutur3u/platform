import { describe, expect, test } from 'bun:test';
import { graphContent } from '../src/ui/lib/graph-layout';
import { findPath, mostLinked, unlinked } from '../src/ui/lib/graph-path';
import type { Graph } from '../src/ui/types';

/** Links as "a>b"; every other id is a record without links. */
function content(links: string[], more: string[] = []) {
  const pairs = links.map((link) => link.split('>') as [string, string]);
  const ids = [...new Set([...pairs.flat(), ...more])];
  const nodes: Graph['nodes'] = ids.map((id, index) => ({ id, collectionId: 'notes', title: `Title ${id}`, degree: pairs.flat().filter((end) => end === id).length, updatedAt: index }));
  return graphContent({ nodes, edges: pairs.map(([source, target]) => ({ source, target, field: `${source}${target}` })), truncated: false }, false);
}
const way = (links: string[], from: string, to: string, more?: string[]) => {
  const { nodes, edges } = content(links, more);
  return findPath(from, to, nodes, edges)?.map(({ node }) => node.id).join('') ?? null;
};

describe('the path between two records', () => {
  test('is the shortest one, whichever way the links point', () => {
    expect(way(['a>b', 'c>b', 'c>d', 'a>x', 'x>y', 'y>z', 'z>d'], 'a', 'd')).toBe('abcd');
    expect(way(['a>b', 'c>b', 'c>d'], 'd', 'a')).toBe('dcba');
    expect(way(['a>b'], 'a', 'b')).toBe('ab');
  });

  test('goes around a record that links to everything when another way is as short', () => {
    const hub = ['a>h', 'h>b', ...Array.from({ length: 30 }, (_, i) => `h>n${i}`)];
    expect(way([...hub, 'a>q', 'q>b'], 'a', 'b')).toBe('aqb');
    expect(way(hub, 'a', 'b')).toBe('ahb');
  });

  test('each step has the link that leads there, and nothing is shown without a way', () => {
    const { nodes, edges } = content(['a>b', 'c>b']);
    expect(findPath('a', 'c', nodes, edges)!.map(({ edge }) => edge?.field)).toEqual([undefined, 'ab', 'cb']);
    expect(way(['a>b', 'c>d'], 'a', 'd')).toBeNull();
    expect(way(['a>b'], 'a', 'x', ['x'])).toBeNull();
    expect(way(['a>b'], 'a', 'a')).toBeNull();
    expect(way(['a>b'], 'a', 'gone')).toBeNull();
  });

  test('loops end, and the same records always give the same way', () => {
    const links = ['a>b', 'b>c', 'c>a', 'c>d', 'b>d', 'd>e'];
    expect(way(links, 'a', 'e')).toBe(way([...links].reverse(), 'a', 'e'));
  });
});

test('the most connected and the unlinked', () => {
  const { nodes } = content(['a>b', 'a>c', 'a>d', 'b>c', 'e>f'], ['x', 'y']);
  expect(mostLinked(nodes, 2).map((node) => node.id)).toEqual(['a', 'b']);
  expect(mostLinked(nodes, 9).map((node) => node.id)).toEqual(['a', 'b', 'c']);
  expect(unlinked(nodes).map((node) => node.id)).toEqual(['y', 'x']);
});
