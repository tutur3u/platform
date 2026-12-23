import { describe, expect, test } from 'bun:test';
import { bubbleRadius, fitBox, fitUnder, fitWhole, frameFocus, isCollapsed, moveCamera, pick, project, step, zoomRange } from '../src/ui/lib/graph-camera';
import { groupRecords, isProjectName } from '../src/ui/lib/graph-groups';
import { graphContent, layoutAspect, layoutGraph, nodeRadius } from '../src/ui/lib/graph-layout';
import { firstRows, groupRows, type LinkRow } from '../src/ui/lib/graph-links';
import { collectionMark, toneOrder } from '../src/ui/lib/graph-marks';
import type { Graph } from '../src/ui/types';

const projects = new Set(['projects']);
/** Projects with notes and tasks of their own, a person known by several, and records on their own. */
function sample(count: number, size: number, loose: number): Graph {
  const nodes: Graph['nodes'] = [];
  const edges: Graph['edges'] = [];
  const add = (id: string, collectionId: string) => nodes.push({ id, collectionId, title: `Title ${id}`, degree: 0 });
  for (let p = 0; p < count; p++) {
    add(`p${p}`, 'projects');
    for (let i = 0; i < size; i++) {
      add(`r${p}-${i}`, i % 3 ? 'notes' : 'tasks');
      edges.push({ source: `r${p}-${i}`, target: `p${p}`, field: 'project' });
    }
    if (p) edges.push({ source: `r${p}-0`, target: `r${p - 1}-1`, field: 'body' });
  }
  for (let i = 0; i < loose; i++) add(`x${i}`, i % 2 ? 'notes' : 'contacts');
  const degree = new Map<string, number>();
  for (const { source, target } of edges) for (const id of [source, target]) degree.set(id, (degree.get(id) ?? 0) + 1);
  return { nodes: nodes.map((node) => ({ ...node, degree: degree.get(node.id) ?? 0 })), edges, truncated: false };
}

describe('graph groups', () => {
  test('records gather around their project, whatever the order they arrive in', () => {
    const graph = sample(4, 9, 0);
    const summary = (nodes: Graph['nodes']) => groupRecords(nodes, graph.edges, projects).map((group) => [group.anchor.id, group.members.map((node) => node.id).sort()]);
    const groups = summary(graph.nodes);
    expect(groups.map(([anchor]) => anchor).sort()).toEqual(['p0', 'p1', 'p2', 'p3']);
    for (const [anchor, members] of groups) expect(members).toEqual([anchor as string, ...Array.from({ length: 9 }, (_, i) => `r${String(anchor).slice(1)}-${i}`)].sort());
    expect(summary([...graph.nodes].reverse())).toEqual(groups);
  });

  test('without projects the most connected record names the group, and every linked record has one group', () => {
    const graph = sample(3, 6, 2);
    const groups = groupRecords(graph.nodes, graph.edges, new Set());
    const members = groups.flatMap((group) => group.members.map((node) => node.id));
    expect(new Set(members).size).toBe(members.length);
    expect(members).toHaveLength(21);
    expect(groups.map((group) => group.anchor.id)).toContain('p1');
    expect(groups.every((group) => group.members.length > 1)).toBe(true);
  });

  test('project collections are known by name in both languages', () => {
    expect(['Projects', 'My project', 'Dự án', 'Các dự án'].every(isProjectName)).toBe(true);
    expect(['Projections', 'Notes'].some(isProjectName)).toBe(false);
  });
});

describe('graph layout', () => {
  for (const [name, graph, aspect] of [['200', sample(12, 14, 20), 1.6], ['2,000', sample(60, 30, 140), 1.6], ['a tall screen', sample(12, 14, 20), 0.6]] as const) {
    test(`points keep apart, groups do not cover each other and the unlinked have their own area: ${name}`, () => {
      const layout = layoutGraph(graph, { linkedOnly: false, projects, aspect });
      expect(layout.nodes).toHaveLength(graph.nodes.length);
      expect(layout.loose?.members.every((node) => node.degree === 0)).toBe(true);
      expect(layout.groupOf.size + layout.loose!.members.length).toBe(graph.nodes.length);
      let covered = 0;
      layout.groups.forEach((a, index) => layout.groups.slice(index + 1).forEach((b) => {
        if (Math.hypot(a.x - b.x, a.y - b.y) < (a.r + b.r) * 0.95) covered++;
      }));
      expect(covered).toBe(0);
      const { bounds } = layout;
      for (const { x, y } of layout.nodes) expect(x >= bounds.x && y >= bounds.y && x <= bounds.x + bounds.width && y <= bounds.y + bounds.height).toBe(true);
      const shape = bounds.width / bounds.height;
      expect(shape / aspect).toBeGreaterThan(0.6);
      expect(shape / aspect).toBeLessThan(1.7);
      const again = layoutGraph(graph, { linkedOnly: false, projects, aspect });
      expect(again.nodes.map(({ x, y }) => [x, y])).toEqual(layout.nodes.map(({ x, y }) => [x, y]));
    });
  }

  test('hidden and generated records stay out, with their links and suggestions', () => {
    const extra = [{ id: 'g', collectionId: 'notes', title: 'Secret', degree: 1, synthetic: true }, { id: 'h', collectionId: 'notes', title: 'Secret', degree: 1, hidden: true }];
    const graph = sample(2, 3, 1);
    graph.nodes.push(...extra);
    graph.edges.push({ source: 'g', target: 'p0', field: 'body' });
    const content = graphContent(graph, true, [{ source: 'h', target: 'p0', words: [], label: '' }, { source: 'r0-0', target: 'p1', words: ['x'], label: 'part of' }]);
    expect(JSON.stringify([content, layoutGraph(graph, { linkedOnly: false }).nodes])).not.toContain('Secret');
    expect(content.nodes).toHaveLength(8);
    expect(content.suggested.map((edge) => [edge.target.id, edge.label])).toEqual([['p1', 'part of']]);
  });

  test('an empty graph and a graph without links still have a picture', () => {
    expect(layoutGraph({ nodes: [], edges: [], truncated: false }, { linkedOnly: false }).nodes).toEqual([]);
    const layout = layoutGraph(sample(0, 0, 30), { linkedOnly: false });
    expect(layout.groups).toEqual([]);
    expect(layout.loose?.members).toHaveLength(30);
  });

  test('hubs are larger, within a bound, and a slightly resized window keeps its picture', () => {
    expect(nodeRadius(0)).toBeLessThan(nodeRadius(4));
    expect(nodeRadius(10_000)).toBe(14);
    expect(layoutAspect(1200, 700)).toBe(layoutAspect(1210, 705));
  });
});

describe('graph camera', () => {
  const size = { width: 1160, height: 660 };
  const view = (graph: Graph, box = size) => {
    const layout = layoutGraph(graph, { linkedOnly: false, projects, aspect: layoutAspect(box.width, box.height) });
    return { layout, fit: fitBox(layout.bounds, box) };
  };

  test('200 and 2,000 records open as points, and become bubbles only when zoomed out or on a small screen', () => {
    for (const graph of [sample(12, 14, 20), sample(60, 30, 140)]) {
      const { fit } = view(graph);
      expect(isCollapsed(fit, fit)).toBe(false);
      expect(isCollapsed({ ...fit, scale: zoomRange(fit).least }, fit)).toBe(true);
    }
    const { fit } = view(sample(60, 30, 140), { width: 358, height: 500 });
    expect(isCollapsed(fit, fit)).toBe(true);
  });

  test('a zoom keeps the point under the pointer, and the graph never leaves the view', () => {
    const { layout, fit } = view(sample(12, 14, 20));
    const at = { x: 500, y: 300 };
    const node = pick(layout, fit, size, false, project(fit, size, layout.nodes[5]!));
    expect(node?.kind === 'node' && node.node).toBe(layout.nodes[5]!);
    const near = moveCamera(fit, size, fit, layout.bounds, { factor: 2, at });
    const world = { x: fit.x + (at.x - size.width / 2) / fit.scale, y: fit.y + (at.y - size.height / 2) / fit.scale };
    expect(project(near, size, world).x).toBeCloseTo(at.x, 3);
    const far = moveCamera(near, size, fit, layout.bounds, { dx: -90_000, dy: 90_000 });
    expect([far.x, far.y]).toEqual([layout.bounds.x + layout.bounds.width, layout.bounds.y]);
  });

  test('bubbles are picked by their size and arrow keys go to what lies that way', () => {
    const { layout, fit } = view(sample(12, 14, 20));
    const camera = { ...fit, scale: zoomRange(fit).least };
    const group = layout.groups[3]!;
    const { x, y } = project(camera, size, group);
    expect(pick(layout, camera, size, true, { x: x + bubbleRadius(group, camera) - 1, y })).toEqual({ kind: 'group', group });
    const items = [{ x: 0, y: 0 }, { x: 10, y: 1 }, { x: 6, y: 40 }, { x: -4, y: 0 }];
    expect(step(items, items[0]!, 1, 0)).toBe(items[1]!);
    expect(step(items, items[0]!, 0, 1)).toBe(items[2]!);
    expect(step(items, items[0]!, 0, -1)).toBeUndefined();
  });
});

test('collections keep their own mark, by colour and shape together', () => {
  const order = toneOrder([{ id: 'empty', count: 0 }, ...Array.from({ length: 30 }, (_, i) => ({ id: `c${i}`, count: 1 }))]);
  expect(order.at(-1)).toBe('empty');
  const marks = order.map((id) => { const { tone, shape } = collectionMark(order, id); return `${tone} ${shape}`; });
  expect(new Set(marks).size).toBe(31);
  expect(new Set(marks.slice(0, 7).map((mark) => mark.split(' ')[0])).size).toBe(7);
  expect(new Set(marks.slice(0, 7).map((mark) => mark.split(' ')[1])).size).toBe(7);
});

test('review rows are listed once, under the record with most of them or under their type', () => {
  const end = (id: string) => ({ id, title: id, collectionId: 'c' });
  const rows: LinkRow[] = [['a', 'hub', 'cites'], ['hub', 'b', 'cites'], ['c', 'hub', 'mentions'], ['d', 'e', 'mentions']]
    .map(([left, right, type]) => ({ key: `${left}${right}`, left: end(left!), right: end(right!), type: type! }));
  const byRecord = groupRows(rows, 'record');
  expect(byRecord.map((group) => [group.record?.id, group.rows.length])).toEqual([['hub', 3], ['d', 1]]);
  expect(groupRows(rows, 'type').map((group) => [group.type, group.rows.length])).toEqual([['cites', 2], ['mentions', 2]]);
  expect(firstRows(byRecord, 2).map((group) => [group.rows.length, group.total])).toEqual([[2, 3]]);
});

describe('what is in focus', () => {
  const size = { width: 1160, height: 688 };
  const layout = layoutGraph(sample(4, 10, 1960), { linkedOnly: false, projects, aspect: layoutAspect(size.width, size.height) });
  const loose = layout.loose!.members;
  const corner = (dx: number, dy: number) => loose.reduce((a, b) => a.x * dx + a.y * dy > b.x * dx + b.y * dy ? a : b);

  test('unlinked records in focus are never left out, however far apart, and keep room for their names', () => {
    const near = loose[700]!;
    const pairs = [[near, loose.find((node) => node.y === near.y && Math.abs(node.x - near.x) > 300)!], [corner(-1, -1), corner(1, 1)], [corner(1, -1), corner(-1, 1)]] as const;
    for (const view of [size, { width: 358, height: 520 }]) for (const pair of pairs) {
      const frame = frameFocus(layout, new Set(pair.map((node) => node.id)), view, fitBox(layout.bounds, view), 52)!;
      expect(frame).toMatchObject({ hideLoose: false, loose: true });
      for (const node of pair) {
        const { x, y } = project(frame.view, view, node);
        const side = Math.min(90, view.width * 0.16);
        expect(x).toBeGreaterThan(side);
        expect(x).toBeLessThan(view.width - side);
        expect(y).toBeGreaterThan(80);
        expect(y).toBeLessThan(view.height - 40);
      }
    }
  });

  test('a corner of the unlinked sheet is still left out when only linked records are in focus', () => {
    const fit = fitBox(layout.bounds, size);
    const frames = layout.groups.map((group) => frameFocus(layout, new Set(group.members.map((node) => node.id)), size, fit, 52)!);
    expect(frames.every((frame) => !frame.loose)).toBe(true);
    expect(frames.some((frame) => frame.hideLoose)).toBe(true);
    expect(frameFocus(layout, new Set(['gone']), size, fit, 52)).toBeUndefined();
  });
});

describe('the whole map', () => {
  const sizes = [[2000, 1100], [1440, 900], [1160, 800], [1000, 900], [800, 700], [390, 844]] as const;
  const graphs = [[1, 4, 0], [3, 6, 4], [7, 11, 6], [12, 14, 20], [48, 14, 6], [60, 30, 140]] as const;
  test('nothing of it lies under the bars at the top or the zoom buttons, and it stays large', () => {
    let gaveWay = 0;
    for (const [width, height] of sizes) for (const [count, each, loose] of graphs) for (const shape of [width / height, 1.6, 0.6]) for (const fill of [false, true]) {
      const size = { width, height };
      const layout = layoutGraph(sample(count, each, loose), { linkedOnly: false, projects, aspect: shape });
      const view = fitWhole(layout, size, 52, fill);
      const named = `${width}x${height} ${count}x${each} ${shape} ${fill}`;
      const parts = [...layout.groups.map((group) => ({ ...project(view, size, group), r: group.r * view.scale })), ...(layout.loose ? [layout.loose].map((box) => ({ ...project(view, size, box), w: box.width * view.scale, h: box.height * view.scale })) : [])];
      for (const part of parts) {
        const box = 'r' in part ? [part.x - part.r, part.y - part.r, part.x + part.r, part.y + part.r] : [part.x, part.y, part.x + part.w, part.y + part.h];
        expect([named, box[0]! >= 0 && box[1]! >= 52 && box[2]! <= width && box[3]! <= height]).toEqual([named, true]);
        // The buttons reach 88 pixels from the left and 52 from below.
        const clear = 'r' in part ? Math.hypot(Math.max(0, part.x - 88), Math.max(0, height - 52 - part.y)) >= part.r : part.x >= 88 || part.y + part.h <= height - 52;
        expect([named, clear]).toEqual([named, true]);
      }
      const { scale } = fitUnder(layout.bounds, size, 52);
      if (view.scale !== scale) gaveWay++;
      expect([named, view.scale >= scale * 0.88]).toEqual([named, true]);
    }
    expect(gaveWay).toBeGreaterThan(0);
  });

  test('a few records take the space of a maximized map, and a full one is never smaller for it', () => {
    for (const [width, height] of sizes) for (const [count, each, loose] of graphs) {
      const size = { width, height };
      const layout = layoutGraph(sample(count, each, loose), { linkedOnly: false, projects, aspect: width / height });
      const [plain, full] = [fitWhole(layout, size, 0), fitWhole(layout, size, 0, true)];
      expect(full.scale).toBeGreaterThanOrEqual(plain.scale);
      if (count > 1) continue;
      // As far as somebody can zoom in by hand, or to the edges.
      const across = layout.groups[0]!.r * 2 * full.scale;
      expect(full.scale >= 6 || across > Math.min(width, height) * 0.7).toBe(true);
      expect(full.scale).toBeGreaterThan(plain.scale);
    }
  });
});
