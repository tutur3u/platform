import { afterEach, beforeEach, expect, test } from 'bun:test';
import { mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { openApp } from '../src/app';
import { dispatch } from '../src/server/router';
import { eventually, rest } from './browser-page';
import { memoryKeychain, temporaryHome } from './helpers';

let data: ReturnType<typeof temporaryHome>, files: ReturnType<typeof temporaryHome>, app: ReturnType<typeof openApp>;
beforeEach(() => { data = temporaryHome(); files = temporaryHome(); app = openApp(data.home, { keychain: memoryKeychain(), logsPath: ':memory:' }); });
afterEach(() => { app.close(); data.cleanup(); files.cleanup(); });

const call = <T,>(method: string, path: string, body?: unknown) => dispatch(app.routes, new Request(`http://localhost${path}`, {
  method, ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
})) as Promise<T>;
function put(name: string, content: Record<string, string>) {
  const root = join(realpathSync(files.home), name);
  mkdirSync(root, { recursive: true });
  for (const [path, text] of Object.entries(content)) writeFileSync(join(root, path), text);
  return root;
}
const connect = async (name: string, content: Record<string, string>) => (await call<{ added: string[] }>('POST', '/api/mind/sources', { paths: [put(name, content)] })).added[0]!;
const state = (id: string, path: string) => (app.store.db.query('SELECT coalesce(reason, state) AS state FROM mind_files WHERE source_id = ? AND path = ?').get(id, path) as { state: string } | null)?.state;
const set = (values: object) => call('PUT', '/api/mind/settings', values);
/** The person's yes to the code of a folder, as the page sends it. */
const yes = async (id: string) => { await call('POST', `/api/mind/sources/${id}/code`, { read: true }); await call('POST', '/api/mind/read'); };

/** Keeps the file `path` open until `goOn`, so that something can happen while it is read. */
function hold(path: string) {
  const sources = app.mind.sources as unknown as { read: (...all: unknown[]) => Promise<unknown> };
  const read = sources.read.bind(sources);
  let goOn = () => {}, reached = false;
  const given = new Promise<void>((resolve) => { goOn = resolve; });
  sources.read = async (...all) => { if ((all[2] as { path: string }).path === path) { reached = true; await given; } return read(...all); };
  return { reached: () => eventually(() => reached), goOn: () => goOn() };
}
/** Longer than the next look takes to begin when something asked for it. */
const settled = async () => { await eventually(() => !app.mind.busy); await rest(2_300); await eventually(() => !app.mind.busy); };

const CODE = { 'plan.md': 'A plan.', 'm.py': 'pier = 4\n', 'z.py': 'quay = 5\n' };
/** Harbour with code that waits, and Quay with a file nobody has read yet. */
async function two(running: boolean) {
  const harbour = await connect('Harbour', CODE), quay = await connect('Quay', { 'old.md': 'One.' });
  await app.mind.sources.scan(new AbortController().signal, () => {});
  put('Quay', { 'new.md': 'Two.' });
  app.mind.start();
  if (!running) await set({ running: false });
  return { harbour, quay };
}

test('a pause after the yes holds: the code waits until Autopilot goes on', async () => {
  const { harbour } = await two(true);
  const held = hold('new.md');
  void app.mind.run();
  await held.reached();
  await yes(harbour);
  await set({ running: false });
  held.goOn();
  await settled();
  expect([app.mind.settings().running, state(harbour, 'm.py')]).toEqual([false, 'mind_code']);
  await set({ running: true });
  await eventually(() => state(harbour, 'z.py') === 'done');
}, 30_000);

test('a pause while the folder of the yes is read ends that as well', async () => {
  const { harbour } = await two(false);
  const held = hold('m.py');
  await yes(harbour);
  await held.reached();
  await set({ running: false });
  held.goOn();
  await settled();
  expect(state(harbour, 'z.py')).toBe('mind_code');
}, 30_000);

test('another setting that is switched off meanwhile does not lose the yes', async () => {
  const { harbour, quay } = await two(false);
  const held = hold('m.py');
  await yes(harbour);
  await held.reached();
  await set({ aiQuestions: false });
  held.goOn();
  await eventually(() => state(harbour, 'm.py') === 'done' && state(harbour, 'z.py') === 'done');
  expect([state(quay, 'new.md'), app.mind.settings().running]).toEqual([undefined, false]);
}, 30_000);

test('nor when a whole look had taken the yes along', async () => {
  const { harbour } = await two(false);
  const held = hold('m.py');
  await call('POST', `/api/mind/sources/${harbour}/code`, { read: true });
  await call('POST', '/api/mind/run');
  await held.reached();
  await set({ aiQuestions: false });
  held.goOn();
  await eventually(() => state(harbour, 'm.py') === 'done' && state(harbour, 'z.py') === 'done');
}, 30_000);

for (const other of [false, true]) test(`a whole look asked for meanwhile follows${other ? ', also when another setting is switched off' : ''}`, async () => {
  const { harbour, quay } = await two(false);
  const held = hold('m.py');
  await yes(harbour);
  await held.reached();
  await call('POST', '/api/mind/run');
  if (other) await set({ aiQuestions: false });
  held.goOn();
  await eventually(() => state(quay, 'new.md') === 'done' && state(harbour, 'z.py') === 'done');
}, 30_000);

test('but not when a pause comes after it', async () => {
  const { harbour, quay } = await two(false);
  const held = hold('m.py');
  await yes(harbour);
  await held.reached();
  await call('POST', '/api/mind/run');
  await set({ running: false });
  held.goOn();
  await settled();
  expect([state(quay, 'new.md'), state(harbour, 'z.py')]).toEqual([undefined, 'mind_code']);
}, 30_000);

test('switched on again meanwhile, Autopilot looks at everything soon, not a minute later', async () => {
  const { harbour, quay } = await two(false);
  const held = hold('m.py');
  await yes(harbour);
  await held.reached();
  await set({ running: true });
  held.goOn();
  await eventually(() => state(quay, 'new.md') === 'done');
}, 30_000);

test('pictures left over in what a person asked for are read next, also while Autopilot is paused', async () => {
  const { harbour } = await two(false);
  const looks: (string[] | undefined)[] = [];
  // The first look runs out of its time for pictures.
  app.mind.sources.scan = async (_signal, _progress, _ms, only) => ({ read: 0, cut: 0, more: looks.push(only && [...only]) === 1 });
  await yes(harbour);
  await eventually(() => looks.length === 2);
  await settled();
  expect(looks).toEqual([[harbour], [harbour]]);
}, 30_000);
