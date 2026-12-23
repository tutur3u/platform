import { afterEach, expect, test } from 'bun:test';
import type { ChatDetail } from '../src/chat/types';
import { closeBubble, openBubble } from '../src/ui/bubble';
import { goBack, kept, opensMidway, placeNow, readPlace } from '../src/ui/lib/same-place';
import { elsewhere } from '../src/ui/lib/start-page';

const before = { window: globalThis.window, document: globalThis.document, location: globalThis.location, history: globalThis.history, fetch: globalThis.fetch };
const touched = new Set<() => void>();
afterEach(() => {
  // A touch ends the scrolling, and another page the place from before.
  for (const touch of touched) touch();
  touched.clear();
  page('#/home');
  kept('any', '');
  Object.assign(globalThis, before);
  closeBubble();
});

/** A page without anything drawn. `shell` answers as the app does. */
function page(hash: string, pathname = '/', shell?: () => Promise<unknown>) {
  const place = { pathname, hash };
  Object.assign(globalThis, {
    window: { addEventListener: (_: string, touch: () => void) => { touched.add(touch); }, removeEventListener() {}, ...(shell && { lumenDesktop: { place: shell } }) },
    document: { querySelectorAll: () => [], visibilityState: 'hidden' }, location: place,
    history: { replaceState: (_: unknown, __: string, to: string) => { place.hash = to.slice(to.indexOf('#')); } },
  });
  return place;
}
const place = { path: '/project/p1', hash: '#/graph', parts: { graph: 'r1', board: false }, spots: [{ area: 'page', index: 0, top: 40, left: 0 }] };

test('what another version kept is taken only where it makes sense', () => {
  expect(readPlace(place)).toEqual(place as never);
  for (const other of [null, 'x', {}, { path: '/', hash: 'graph' }, { path: '/', hash: '' }, { path: 1, hash: '#/home' }]) expect(readPlace(other)).toBeUndefined();
  expect(readPlace({ path: '/', hash: '#/home', parts: { a: { b: 1 }, c: 2 }, spots: [null, { area: 'constructor', index: 0, top: 1, left: 0 }, { area: 'page', index: 0, top: '9', left: 0 }], chat: { open: 1, turns: ['t1', 2] } }))
    .toEqual({ path: '/', hash: '#/home', parts: { c: 2 }, spots: [], chat: { open: false, turns: ['t1'] } });
});

test('after an update the same page opens with what it had open, once', async () => {
  const now = page('', '/project/p1', async () => place);
  await goBack();
  expect(now.hash).toBe('#/graph');
  expect(kept('board', true)).toBe(false);
  // Another kind of value, or a second visit, counts as nothing.
  expect(kept('graph', 1)).toBeUndefined();
  expect(kept('graph', '')).toBeUndefined();
  now.hash = '#/home';
  expect(kept('board', true)).toBeUndefined();
});

test('another project, an ordinary start and a shell without an answer change nothing', async () => {
  for (const shell of [async () => ({ ...place, path: '/' }), async () => null, async () => { throw new Error('No handler'); }, undefined]) {
    const now = page('#/home', '/project/p1', shell);
    await goBack();
    expect(now.hash).toBe('#/home');
  }
});

test('after an update from the first project it opens again, although another one opens with Lumen', async () => {
  const asked: string[] = [];
  const shell = (found: unknown) => async () => found;
  const start = async (found: unknown, started = true) => {
    const now = page('#/home', '/', shell(found));
    Object.assign(globalThis, { fetch: async (path: string) => { asked.push(path); return Response.json({ root: 'p0', opens: 'p2', workspaces: [], current: 'p0' }); } });
    return [await elsewhere(started), now.hash];
  };
  expect(await start({ ...place, path: '/' })).toEqual([undefined, '#/graph']);
  expect(asked).toEqual([]);
  // An ordinary start, and one whose project from before is gone, open the chosen project.
  expect(await start(null)).toEqual(['/project/p2', '#/home']);
  expect(await start(place)).toEqual(['/project/p2', '#/home']);
  // Only the link that Lumen opens itself with leads there.
  expect(await start(null, false)).toEqual([undefined, '#/home']);
  expect(asked).toEqual(['/api/workspaces', '/api/workspaces']);
});

test('a chat opens in its middle only when it was left there', async () => {
  for (const [spots, midway] of [[[{ area: 'chat', index: 0, top: 0, left: 0, turn: { id: 't1', at: -20 } }], true], [[], false]] as const) {
    page('', '/', async () => ({ path: '/', hash: '#/chat?thread=c1', parts: {}, spots }));
    await goBack();
    expect(opensMidway()).toBe(midway);
  }
});

test('the link of a chat without a message is not kept, as it ends with the window', () => {
  page('#/chat?thread=draft-c1');
  expect(placeNow().hash).toBe('#/chat');
  page('#/chat?thread=c1');
  expect(placeNow().hash).toBe('#/chat?thread=c1');
});

test('the small window comes back with its answers, without their words being kept', async () => {
  // A copy of its own: other tests leave answers in the shared one.
  const own = '../src/ui/window-chat?same-place';
  const { keptWindow, showAgain } = await import(own) as typeof import('../src/ui/window-chat');
  closeBubble();
  expect(keptWindow()).toBeUndefined();
  openBubble();
  expect(keptWindow()).toEqual({ open: true, turns: [] });
  const turns = [{ id: 't1', question: 'Earlier, on the Chat page' }, { id: 't2', question: 'When does it open?' }];
  showAgain({ open: true, thread: 'c1', turns: ['t2', 'gone'] }, { thread: { id: 'c1' }, turns } as unknown as ChatDetail);
  expect(keptWindow()).toEqual({ open: true, thread: 'c1', turns: ['t2'] });
  expect(JSON.stringify(keptWindow())).not.toContain('open?');
  // Something is there already.
  showAgain({ open: true, thread: 'c2', turns: ['t1'] }, { thread: { id: 'c2' }, turns } as unknown as ChatDetail);
  expect(keptWindow()?.thread).toBe('c1');
});
