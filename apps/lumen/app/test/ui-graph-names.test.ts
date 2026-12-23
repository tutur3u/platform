import { describe, expect, test } from 'bun:test';
import { bubbleRadius, drawnRadius, fitBox, isCollapsed, project as onScreen } from '../src/ui/lib/graph-camera';
import type { Scene } from '../src/ui/lib/graph-draw';
import { type GraphLayout, layoutAspect, layoutGraph, layoutWidth } from '../src/ui/lib/graph-layout';
import { fitTitle, type Name, placeNames, titleDifferences, wrap } from '../src/ui/lib/graph-names';
import type { Graph } from '../src/ui/types';

const width = (text: string) => text.length * 6.4;
const places = ['Đà Nẵng', 'Cần Thơ', 'the old ferry pier', 'Huế', 'the night market', 'Đà Lạt'];
const project = (index: number) => `${index % 2 ? 'Dự án cải tạo vườn trên mái khu chung cư ở' : 'Project for a shared reading room near'} ${places[index % 6]} ${index + 1}`;
function long(count: number, size: number): Graph {
  const nodes: Graph['nodes'] = [];
  const edges: Graph['edges'] = [];
  for (let p = 0; p < count; p++) {
    nodes.push({ id: `p${p}`, collectionId: 'projects', title: project(p), degree: 0 });
    for (let i = 0; i < size; i++) {
      nodes.push({ id: `r${p}-${i}`, collectionId: 'notes', title: `${i % 2 ? 'Kế hoạch tổ chức buổi họp nhóm về' : 'Meeting notes from the planning session about'} ${places[i % 6]} ${p}.${i}`, degree: 0 });
      edges.push({ source: `r${p}-${i}`, target: `p${p}`, field: 'body' });
      if (i % 9 === 0) edges.push({ source: `r${p}-${i}`, target: `p${(p + 1) % count}`, field: 'body' });
    }
  }
  const degree = new Map<string, number>();
  for (const { source, target } of edges) for (const id of [source, target]) degree.set(id, (degree.get(id) ?? 0) + 1);
  return { nodes: nodes.map((node) => ({ ...node, degree: degree.get(node.id) ?? 0 })), edges, truncated: false };
}
function scene(graph: Graph, more: (layout: GraphLayout) => Partial<Scene> = () => ({}), size = { width: 1160, height: 700 }): Scene {
  const layout = layoutGraph(graph, { linkedOnly: false, projects: new Set(['projects']), aspect: layoutAspect(size.width, size.height), width: layoutWidth(size.width) });
  const near = new Map<string, Set<string>>();
  for (const { source, target } of layout.edges) for (const [a, b] of [[source.id, target.id], [target.id, source.id]] as const) near.set(a, (near.get(a) ?? new Set()).add(b));
  const camera = fitBox(layout.bounds, size);
  return { layout, near, camera, size, collapsed: isCollapsed(camera, camera), order: [], matches: null, reserved: [], untitled: 'Untitled', loose: 'No links yet', groupName: (group) => group.anchor.title, glyphs: new Map(), suggested: [], fade: 1, ...more(layout) } as Scene;
}
const place = (value: Scene) => placeNames((_, text) => width(text), value);
const overlaps = (names: Name[]) => names.flatMap((a, index) => names.slice(index + 1).filter((b) =>
  a.rect[0] < b.rect[2] && a.rect[2] > b.rect[0] && a.rect[1] < b.rect[3] && a.rect[3] > b.rect[1]).map((b) => [a.lines, b.lines]));
const text = (name: Name) => name.lines.join(' ');

describe('graph names', () => {
  test('a title takes two even lines before it is cut', () => {
    expect(wrap(width, 'Kế hoạch tổ chức buổi họp', 100, 2)).toEqual(['Kế hoạch tổ', 'chức buổi họp']);
    expect(wrap(width, 'one two three four', 40, 2)).toBeUndefined();
    expect(fitTitle(width, 'Short', 0, 100, 2)).toEqual({ lines: ['Short'], full: true });
  });

  test('titles that start alike stay apart when they are cut, and keep their first words', () => {
    const titles = Array.from({ length: 12 }, (_, index) => project(index));
    titles.push('Winter radio', `${project(1)} phần tiếp`);
    const differs = titleDifferences(titles);
    for (const most of [96, 130]) {
      const cut = titles.map((title) => fitTitle(width, title, differs.get(title)!, most, 2)!.lines.join(' '));
      expect(new Set(cut).size).toBe(titles.length);
      expect(cut[1]!).toStartWith('Dự án');
      expect(cut[0]!).toStartWith('Project');
      expect(cut[12]).toBe('Winter radio');
    }
  });

  test('every group has a name, and no name covers another, at 350 and 2,000 records', () => {
    for (const graph of [long(8, 42), long(40, 50)]) {
      const names = place(scene(graph));
      expect(overlaps(names)).toEqual([]);
      const named = new Set(names.map((name) => name.id));
      expect(graph.nodes.filter((node) => node.collectionId === 'projects' && !named.has(node.id))).toEqual([]);
    }
  });

  test('a highlighted title is whole and the best connected records linked to it are named, also in other groups', () => {
    const graph = long(8, 42);
    const value = scene(graph, (layout) => ({ selected: 'p3', focus: new Set(['p3', ...layout.edges.filter((edge) => edge.target.id === 'p3').map((edge) => edge.source.id)]) }));
    const names = place(value);
    expect(overlaps(names)).toEqual([]);
    const main = names.find((name) => name.id === 'p3')!;
    expect(main.full).toBe(true);
    expect(text(main)).toBe(project(3));
    const named = new Set(names.filter((name) => !name.faint).map((name) => name.id));
    // 43 highlighted records are too many to name at this size, but those in other groups all are.
    expect([...value.focus!].filter((id) => id.startsWith('r2-') && !named.has(id))).toEqual([]);
    expect([...value.focus!].some((id) => id.startsWith('r2-'))).toBe(true);
    expect(named.size).toBeGreaterThan(15);
    expect(named.size).toBeLessThan(35);
    expect(names.filter((name) => name.faint).length).toBeGreaterThan(0);
  });

  test('a small highlight names every record in it, and zooming in names the rest of a large one', () => {
    const graph = long(8, 42);
    const few = new Set(['p3', ...Array.from({ length: 14 }, (_, i) => `r3-${i}`)]);
    const small = place(scene(graph, () => ({ selected: 'p3', focus: few })));
    expect([...few].filter((id) => !small.some((name) => name.id === id))).toEqual([]);
    const near = scene(graph, (layout) => {
      const { x, y } = layout.groups.find((group) => group.anchor.id === 'p3')!;
      return { focus: new Set(layout.groups.find((group) => group.anchor.id === 'p3')!.members.map((node) => node.id)), camera: { x, y, scale: 2 }, collapsed: false };
    });
    expect(place(near).filter((name) => near.focus!.has(name.id!)).length).toBeGreaterThan(30);
  });

  test('the parts of a chosen record are named with it, wherever they are', () => {
    const graph = long(8, 42);
    const parts = new Set(['r3-1', 'r5-2', 'r7-3']);
    const named = (more: object) => new Set(place(scene(graph, () => ({ selected: 'p3', ...more }))).filter((name) => !name.faint).map((name) => name.id));
    expect([...parts].filter((id) => !named({ parts }).has(id))).toEqual([]);
    expect([...parts].filter((id) => named({}).has(id))).toEqual([]);
  });

  test('a highlighted group keeps its whole title when the details cover the places beside it', () => {
    const graph = long(8, 42);
    const names = place(scene(graph, (layout) => {
      const node = layout.nodes.find((item) => item.id === 'r5-1')!;
      return { active: { kind: 'node', node }, reserved: [[300, 100, 860, 600]] };
    }));
    expect(names.find((name) => name.id === 'p5' && !name.faint)?.full).toBe(true);
    expect(overlaps(names)).toEqual([]);
  });

  test('names keep clear of the controls over the graph', () => {
    const names = place(scene(long(8, 42), () => ({ reserved: [[0, 0, 500, 60]] })));
    expect(names.filter(({ rect }) => rect[0] < 500 && rect[1] < 60)).toEqual([]);
  });

  // The map on a phone 390 pixels wide, with room taken by the zoom buttons.
  for (const [count, records, loose] of [[6, 42, 20], [10, 24, 8], [16, 14, 0], [3, 60, 40], [20, 8, 5]] as const) {
    test(`on a phone every group has a name and none covers a record, another name or the unlinked records: ${count} groups`, () => {
      const graph = long(count, records);
      for (let i = 0; i < loose; i++) graph.nodes.push({ id: `x${i}`, collectionId: 'notes', title: `Loose ${i}`, degree: 0 });
      for (const height of [420, 510]) {
        const value = scene(graph, () => ({ reserved: [[4, height - 52, 92, height - 4]] }), { width: 358, height });
        const names = place(value);
        expect(overlaps(names)).toEqual([]);
        const groups = names.filter((name) => name.id);
        const named = new Set(groups.map((name) => name.id));
        expect(value.layout.groups.filter((group) => !named.has(group.anchor.id)).map((group) => group.anchor.id)).toEqual([]);
        if (loose) expect(names.some((name) => !name.id && name.lines[0]!.startsWith('No links yet'))).toBe(true);
        // Many small groups open as one bubble each.
        const marks = value.collapsed ? value.layout.groups.map((group) => ({ id: group.anchor.id, ...onScreen(value.camera, value.size, group), r: bubbleRadius(group, value.camera) }))
          : value.layout.nodes.map((node) => ({ id: node.id, ...onScreen(value.camera, value.size, node), r: drawnRadius(node, value.camera) }));
        const covered = groups.flatMap(({ id, rect }) => marks.filter(({ x, y, r }) => Math.hypot(Math.max(rect[0] - x, 0, x - rect[2]), Math.max(rect[1] - y, 0, y - rect[3])) < r - 0.5).map((mark) => [id, mark.id]));
        expect(covered).toEqual([]);
        const sheet = value.layout.loose;
        if (!sheet) continue;
        const { x, y } = onScreen(value.camera, value.size, sheet);
        const [right, bottom] = [x + sheet.width * value.camera.scale, y + sheet.height * value.camera.scale];
        expect(groups.filter(({ rect }) => rect[0] < right && rect[2] > x && rect[1] < bottom && rect[3] > y)).toEqual([]);
      }
    });
  }

  // Groups of very uneven size, from one with 60 records down to many with one or two.
  const uneven = (count: number, total: number): Graph => {
    const titles = ['Harbour lights evening walk', 'Dự án cải tạo vườn trên mái khu phố Tây', 'Paper boats', 'Night bus map for visitors and shift workers', 'Thư viện rêu và cây bụi', 'Tide tables'];
    const shares = Array.from({ length: count }, (_, index) => 1 / (index + 1.5));
    const whole = shares.reduce((a, b) => a + b);
    const nodes: Graph['nodes'] = Array.from({ length: 20 }, (_, i) => ({ id: `x${i}`, collectionId: 'notes', title: `Loose ${i}`, degree: 0 }));
    const edges: Graph['edges'] = [];
    shares.forEach((share, p) => {
      const size = Math.max(1, Math.round(share / whole * (total - count)));
      nodes.push({ id: `p${p}`, collectionId: 'projects', title: `${titles[p % 6]} ${p + 1}`, degree: size });
      for (let i = 0; i < size; i++) {
        nodes.push({ id: `r${p}-${i}`, collectionId: i % 3 ? 'notes' : 'tasks', title: `Note ${p}.${i}`, degree: 1 });
        edges.push({ source: `r${p}-${i}`, target: `p${p}`, field: 'body' });
        if (i % 6 === 0) edges.push({ source: `r${p}-${i}`, target: `p${(p * 7 + i + 1) % count}`, field: 'body' });
      }
    });
    return { nodes, edges, truncated: false };
  };
  for (const [count, total] of [[45, 400], [25, 600], [8, 350]] as const) {
    test(`on a computer every group has a name and none covers a record or another name: ${count} uneven groups`, () => {
      for (const size of [{ width: 920, height: 690 }, { width: 1160, height: 690 }, { width: 1600, height: 850 }]) {
        const value = scene(uneven(count, total), () => ({}), size);
        const names = place(value);
        expect(value.collapsed).toBe(false);
        expect(overlaps(names)).toEqual([]);
        const groups = names.filter((name) => name.id?.startsWith('p'));
        expect(groups).toHaveLength(count);
        for (const loose of ['No links yet', 'Chưa có liên kết']) expect(place({ ...value, loose }).some((name) => !name.id && name.lines.join(' ').startsWith(loose))).toBe(true);
        const marks = value.layout.nodes.map((node) => ({ id: node.id, ...onScreen(value.camera, value.size, node), r: drawnRadius(node, value.camera) }));
        expect(groups.flatMap(({ id, rect }) => marks.filter(({ x, y, r }) => Math.hypot(Math.max(rect[0] - x, 0, x - rect[2]), Math.max(rect[1] - y, 0, y - rect[3])) < r - 0.5).map((mark) => [id, mark.id]))).toEqual([]);
        // There is room for most titles as they are on a large screen.
        if (size.width === 1600) expect(groups.filter((name) => name.full).length).toBeGreaterThan(count * 0.8);
      }
    });
  }
});
