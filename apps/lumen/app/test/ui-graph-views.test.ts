import { describe, expect, test } from 'bun:test';
import { parseGraphSearch } from '../src/ui/lib/graph-search';
import { projectSections, timeSections } from '../src/ui/lib/graph-arrange';
import { settle } from '../src/ui/lib/graph-camera';
import { layoutGraph } from '../src/ui/lib/graph-layout';
import { LINK_LOOKS, linkLooks, linkTone, SUGGESTED_DASH } from '../src/ui/lib/graph-marks';
import { between } from '../src/ui/lib/graph-motion';
import type { Graph } from '../src/ui/types';

const projects = new Set(['projects']);
function dated(count: number, days: number, undated = 0): Graph {
  const nodes: Graph['nodes'] = [{ id: 'p', collectionId: 'projects', title: 'Harbour', degree: count, date: '2026-01-05' }];
  for (let i = 0; i < count; i++) {
    const date = new Date(Date.UTC(2026, 0, 5) + Math.floor(i * days / count) * 864e5).toISOString().slice(0, 10);
    nodes.push({ id: `n${i}`, collectionId: 'notes', title: `Note ${i}`, degree: 1, date });
  }
  for (let i = 0; i < undated; i++) nodes.push({ id: `u${i}`, collectionId: 'notes', title: `Undated ${i}`, degree: 0 });
  return { nodes, edges: Array.from({ length: count }, (_, i) => ({ source: `n${i}`, target: 'p', field: 'body' })), truncated: false };
}

describe('graph address', () => {
  const focus = (value: unknown) => parseGraphSearch({ focus: value }).focus;
  test('focus takes one id or several, once each', () => {
    expect(focus('8c4734f7-2da7-4bf6-a7bf-54702a2f418b')).toBe('8c4734f7-2da7-4bf6-a7bf-54702a2f418b');
    expect(focus('a1,b_2,a1')).toBe('a1,b_2');
    expect(parseGraphSearch({ view: 'links', focus: 'a' })).toMatchObject({ view: 'links', focus: 'a' });
  });
  test('focus leaves out what is not an id and stops at 200', () => {
    expect(focus('a,<b>,../c,d e,' + 'x'.repeat(65))).toBe('a');
    for (const bad of [undefined, 7, ['a'], {}, '', ',,', '<script>']) expect(focus(bad)).toBeUndefined();
    expect(focus(Array.from({ length: 500 }, (_, i) => `id${i}`).join())!.split(',')).toHaveLength(200);
  });
  test('source takes one id, and anything else is left out', () => {
    expect(parseGraphSearch({ view: 'links', review: 'connect', source: 'a1-b_2' })).toMatchObject({ view: 'links', review: 'connect', source: 'a1-b_2' });
    for (const bad of [undefined, 7, ['a'], '', 'a,b', '../a', 'x'.repeat(65)]) expect(parseGraphSearch({ source: bad }).source).toBeUndefined();
  });
});

describe('graph arrangements', () => {
  test('by date, records go in days, months, quarters or years, in order, and the undated come last', () => {
    const sections = (days: number, undated = 0) => timeSections(layoutGraph(dated(60, days, undated), { linkedOnly: false }).nodes);
    const unit = (days: number) => { const title = sections(days)[0]!.title!; return title.kind === 'period' && title.unit; };
    expect([10, 200, 1_200, 4_000].map(unit)).toEqual(['day', 'month', 'quarter', 'year']);
    const months = sections(200, 3);
    expect(months.at(-1)!.title).toEqual({ kind: 'undated' });
    expect(months.at(-1)!.members).toHaveLength(3);
    const days = months.slice(0, -1).map(({ title }) => title?.kind === 'period' ? title.day : '');
    expect(days).toEqual([...days].sort());
    expect(months.flatMap((section) => section.members)).toHaveLength(64);
  });

  test('by project, each project leads its box and the rest share the last one', () => {
    const { nodes, edges } = layoutGraph(dated(9, 5, 4), { linkedOnly: false, projects });
    const sections = projectSections(nodes, edges.map(({ source, target }) => ({ source: source.id, target: target.id })), projects);
    expect(sections.map(({ members }) => members.length)).toEqual([10, 4]);
    expect(sections[0]!.members[0]!.id).toBe('p');
    expect(sections[1]!.title).toEqual({ kind: 'none' });
  });

  for (const arrangement of ['projects', 'time'] as const) test(`every record is inside its box and no boxes or points touch: ${arrangement}`, () => {
    for (const aspect of [0.6, 1.78]) {
      const layout = layoutGraph(dated(300, 200, 40), { linkedOnly: false, projects, aspect, arrangement });
      const boxes = layout.groups.map((group) => group.box!);
      expect(boxes.flatMap((a, i) => boxes.slice(i + 1).filter((b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height))).toEqual([]);
      for (const { members, box, heading } of layout.groups) for (const { x, y, r } of members) {
        expect(x - r > box!.x && x + r < box!.x + box!.width && y - r > box!.y + heading! && y + r < box!.y + box!.height).toBe(true);
      }
      expect(new Set(layout.nodes.map(({ x, y }) => `${x} ${y}`)).size).toBe(layout.nodes.length);
      expect(Math.max(...layout.nodes.map((node) => node.r)) * 1.45).toBeLessThan(13);
    }
  });
});

describe('graph looks and movement', () => {
  test('the most used words are plain, no two of the first five look alike, and suggestions look like none of them', () => {
    const looks = linkLooks(['b', 'a', 'a', 'a', 'b', 'c', 'd', 'e', 'f', 'g']);
    expect([looks.get('a'), looks.get('b'), looks.get('f'), looks.get('g')]).toEqual([0, 1, LINK_LOOKS.length - 1, LINK_LOOKS.length - 1]);
    expect(new Set([...LINK_LOOKS, SUGGESTED_DASH].map((dash) => dash.join())).size).toBe(LINK_LOOKS.length + 1);
    const tones = LINK_LOOKS.map((_, index) => linkTone(index)).filter(Boolean);
    expect(new Set(tones).size).toBe(tones.length);
  });

  test('a move starts and ends exactly where it should', () => {
    const [from, to] = [{ x: 0, y: 0, scale: 0.5 }, { x: 400, y: -80, scale: 3 }];
    expect(between(from, to, 0)).toMatchObject(from);
    expect(between(from, to, 1)).toMatchObject(to);
    const half = between(from, to, 0.5);
    expect(half.scale).toBeGreaterThan(0.5);
    expect(half.scale).toBeLessThan(3);
  });

  test('a view with an empty side and a cut one moves over, and never loses what is in focus', () => {
    const bounds = { x: 0, y: 0, width: 1_000, height: 400 };
    const size = { width: 800, height: 400 };
    const keep = { x: 100, y: 100, width: 100, height: 100 };
    const moved = settle({ x: 200, y: 200, scale: 1 }, bounds, keep, size);
    expect(moved.x).toBeGreaterThan(300);
    expect(moved.x - 400).toBeLessThanOrEqual(keep.x);
    expect(settle({ x: 500, y: 200, scale: 1 }, bounds, keep, size).x).toBe(500);
  });
});
