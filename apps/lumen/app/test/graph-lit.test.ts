import { afterEach, expect, test } from 'bun:test';
import { openApp } from '../src/app';
import type { AskSource } from '../src/generate/ask-context';
import { fitWhole, project } from '../src/ui/lib/graph-camera';
import { layoutGraph } from '../src/ui/lib/graph-layout';
import { clearRooms, frameInRooms, intoRooms, middleOf } from '../src/ui/lib/graph-room';
import { memoryKeychain, temporaryHome } from './helpers';

const area = (left: number, top: number, width: number, height: number) => ({ left, top, right: left + width, bottom: top + height });
const map = area(240, 80, 1_180, 800);
const chat = area(1_024, 280, 400, 604);

test('the chat leaves the map beside it and above it, and nothing when it covers the map', () => {
  expect(clearRooms(map)).toEqual([{ left: 0, top: 0, width: 1_180, height: 800 }]);
  expect(clearRooms(map, area(0, 0, 200, 900))).toHaveLength(1);
  expect(clearRooms(map, chat)).toEqual([{ left: 0, top: 0, width: 772, height: 800 }]);
  expect(clearRooms(area(0, 60, 390, 780), area(8, 200, 374, 636))).toEqual([]);
});

test('every record an answer used is in view and clear of the chat', () => {
  const nodes = Array.from({ length: 80 }, (_, i) => ({ id: `n${i}`, collectionId: `c${i % 4}`, title: `Lantern ${i}`, degree: 1 }));
  const edges = nodes.slice(1).map((node, i) => ({ source: nodes[Math.floor(i / 5)]!.id, target: node.id, field: 'about' }));
  const size = { width: 1_180, height: 800 };
  const layout = layoutGraph({ nodes, edges, truncated: false }, { aspect: 1.4, width: 1_000, linkedOnly: false, projects: new Set(), arrangement: 'groups' });
  const fit = fitWhole(layout, size, 52);
  for (const ids of [['n1'], ['n3', 'n40', 'n77'], nodes.map((node) => node.id)]) {
    const { view } = frameInRooms(layout, new Set(ids), size, fit, 52, clearRooms(map, chat))!;
    for (const node of layout.nodes.filter((item) => ids.includes(item.id))) {
      const at = project(view, size, node);
      expect(at.x).toBeGreaterThan(0);
      expect(at.x).toBeLessThan(chat.left - map.left);
      expect(at.y).toBeGreaterThan(52);
      expect(at.y).toBeLessThan(size.height);
      // Not under the zoom buttons.
      expect(at.x < 200 && at.y > size.height - 60).toBe(false);
    }
  }
});

test('a record somebody goes to lands beside the chat', () => {
  const size = { width: 1_180, height: 800 };
  const rooms = clearRooms(map, chat);
  expect(middleOf(rooms, size)).toEqual({ x: 772 / 2 - 590, y: 0 });
  expect(middleOf(clearRooms(map), size)).toEqual({ x: 0, y: 0 });
  expect(middleOf([], size)).toEqual({ x: 0, y: 0 });
  // Under the chat, already clear of it, under the bars, and with no room left beside the chat.
  expect(intoRooms({ x: 900, y: 500 }, rooms, size, 40, 0)).toEqual({ dx: 732 - 900, dy: 0 });
  expect(intoRooms({ x: 500, y: 500 }, rooms, size, 40, 0)).toEqual({ dx: 0, dy: 0 });
  expect(intoRooms({ x: 500, y: 20 }, rooms, size, 40, 52)).toEqual({ dx: 0, dy: 72 });
  expect(intoRooms({ x: 1_170, y: 500 }, [], size, 40, 0)).toEqual({ dx: -30, dy: 0 });
});

const before = Object.getOwnPropertyDescriptor(globalThis, 'document');
afterEach(() => { if (before) Object.defineProperty(globalThis, 'document', before); else Reflect.deleteProperty(globalThis, 'document'); });

test('an answer moves nothing under a chat that covers the map, and a press closes that chat', async () => {
  const [ask, bubble] = await Promise.all([import('../src/ui/graph-ask'), import('../src/ui/bubble')]);
  let over: object | undefined = area(8, 200, 374, 636);
  Object.defineProperty(globalThis, 'document', { configurable: true, value: { querySelector: (query: string) => {
    const found = query.includes('chat-window') ? over : area(0, 60, 390, 780);
    return found && { getBoundingClientRect: () => found };
  } } });
  const source: AskSource = { id: 'a', collectionId: 'c', title: 'Lantern', linked: false };
  let seen = 0;
  const stop = ask.watchAsk(() => { seen++; });
  ask.lightUp([source], 0);
  expect(ask.graphAsk()).toBeUndefined();
  ask.openMap(false);
  ask.lightUp([source], 0);
  expect(ask.graphAsk()).toBeUndefined();
  bubble.openBubble();
  ask.showOnMap([source]);
  expect(ask.graphAsk()).toEqual({ sources: [source], one: true, hold: false, alone: true });
  over = undefined;
  const start = performance.now();
  ask.touchMap();
  ask.lightUp([source], start - 1);
  expect(ask.graphAsk()).toMatchObject({ one: false, hold: true, alone: false });
  ask.lightUp([source], performance.now() + 1);
  expect(ask.graphAsk()).toMatchObject({ hold: false });
  ask.closeMap();
  expect(ask.graphAsk()).toBeUndefined();
  expect(seen).toBeGreaterThan(3);
  stop();
});

test('records asked for are drawn before the most linked ones, and a deleted one is not', () => {
  const home = temporaryHome();
  const { store, db } = openApp(home.home, { keychain: memoryKeychain() });
  const notes = store.createRecords('default-notes', Array.from({ length: 6 }, (_, i) => ({ title: `Lantern ${i}`, body: i ? '[[Lantern 0]]' : '' })));
  const last = notes.at(-1)!.id;
  const ids = (first?: string[]) => store.links.graph(undefined, 2, first).nodes.map((node) => node.id);
  const quiet = notes.map((note) => note.id).find((id) => !ids().includes(id) && id !== last)!;
  expect(ids([quiet])[0]).toBe(quiet);
  // Only a place in the same list: a dataset stays a limit, and an id from anywhere else changes nothing.
  expect(store.links.graph('default-tasks', 2, [quiet]).nodes).toEqual([]);
  expect(ids(['id-of-another-project'])).toEqual(ids());
  store.deleteRecord(quiet);
  expect(ids([quiet])).not.toContain(quiet);
  db.close();
  home.cleanup();
});
