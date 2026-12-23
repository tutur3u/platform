import { afterEach, beforeEach, expect, spyOn, test } from 'bun:test';
import { adoptToken, api } from '../src/ui/api';
import { justStarted } from '../src/ui/lib/start-page';

const names = ['location', 'history', 'localStorage', 'fetch'] as const;
const original = names.map((name) => Object.getOwnPropertyDescriptor(globalThis, name));
const store = new Map<string, string>();
let page = { hash: '', pathname: '/' };
let accepts = 'good';
let sent: (string | undefined)[] = [];
let down = false;
let hangs = false;

beforeEach(() => {
  store.clear(); sent = []; down = false; hangs = false; accepts = 'good';
  const values = {
    get location() { return page; },
    history: { replaceState: () => { page = { ...page, hash: '' }; } },
    localStorage: { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => void store.set(key, value) },
    fetch: async (_path: string, init: RequestInit) => {
      const token = (init.headers as Record<string, string>)['x-lumen-token'];
      sent.push(token);
      if (hangs) await new Promise((_, reject) => { if (init.signal?.aborted) reject(init.signal.reason); else init.signal?.addEventListener('abort', () => reject(init.signal!.reason)); });
      if (down) throw new TypeError('offline');
      return token === accepts ? Response.json({}) : Response.json({ error: 'unauthorized' }, { status: 401 });
    },
  };
  for (const name of names) Object.defineProperty(globalThis, name, { configurable: true, get: () => values[name] });
});
afterEach(() => names.forEach((name, index) => {
  if (original[index]) Object.defineProperty(globalThis, name, original[index]); else Reflect.deleteProperty(globalThis, name);
}));

const open = async (hash: string) => { page = { hash, pathname: '/' }; const done = adoptToken(); expect(page.hash).toBe(hash.includes('token=') ? '' : hash); await done; };

test('a link from a website cannot replace the session this browser has', async () => {
  store.set('lumen.token', 'good');
  await open('#token=x');
  expect(store.get('lumen.token')).toBe('good');
  await api('/api/anything');
  expect(sent).toEqual(['x', 'good']);
  // The page can be opened again without a link.
  await open('');
  await api('/api/anything');
  expect(sent.at(-1)).toBe('good');
});

test('the link of a new session replaces the old one once Lumen accepts it', async () => {
  store.set('lumen.token', 'old');
  await open('#token=good');
  expect(store.get('lumen.token')).toBe('good');
  await api('/api/anything');
  expect(sent).toEqual(['good', 'good']);
});

test('a token that was not accepted is never saved', async () => {
  await open('#token=x');
  expect(store.size).toBe(0);
  store.set('lumen.token', 'good');
  down = true;
  await open('#token=x');
  expect(store.get('lumen.token')).toBe('good');
});

test('a good link is kept when Lumen could not answer at once', async () => {
  store.set('lumen.token', 'old');
  down = true;
  await open('#token=good');
  expect(store.get('lumen.token')).toBe('old');
  down = false;
  await api('/api/anything');
  expect(store.get('lumen.token')).toBe('good');
  expect(sent).toEqual(['good', 'good']);
});

test('a bad link that could not be checked gives way to the session this browser has', async () => {
  store.set('lumen.token', 'good');
  down = true;
  await open('#token=x');
  down = false;
  await Promise.all([api('/api/one'), api('/api/two')]);
  expect(sent).toEqual(['x', 'x', 'x', 'good', 'good']);
  expect(store.get('lumen.token')).toBe('good');
});

test('the page does not wait for a check that gets no answer', async () => {
  const limit = spyOn(AbortSignal, 'timeout').mockImplementation(() => AbortSignal.abort());
  try {
    store.set('lumen.token', 'old');
    hangs = true;
    await open('#token=good');
    hangs = false;
    await api('/api/anything');
    expect(store.get('lumen.token')).toBe('good');
  } finally { limit.mockRestore(); }
});

test('the link of the session already open asks nothing', async () => {
  store.set('lumen.token', 'good');
  await open('#token=good');
  expect(sent).toEqual([]);
});

test('only the link that Lumen opens itself with counts as a start, not a visit to the first project', () => {
  const at = (pathname: string, hash: string) => justStarted({ pathname, hash });
  expect([at('/', '#token=abc'), at('/', '#/home'), at('/', ''), at('/', '#/c/token=abc'), at('/project/1', '#token=abc')]).toEqual([true, false, false, false, false]);
});
