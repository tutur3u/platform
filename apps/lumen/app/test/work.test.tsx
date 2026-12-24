import { afterAll, beforeAll, expect, test } from 'bun:test';
import { mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { openApp } from '../src/app';
import { LocalJobs } from '../src/local-ai/jobs';
import { dispatch } from '../src/server/router';
import { I18nProvider } from '../src/ui/i18n';
import { firstJob, percentDone, signOf } from '../src/ui/lib/work-view';
import { useWorkWords } from '../src/ui/work-api';
import { WorkBoard } from '../src/work/board';
import { downloadWork, readingWork } from '../src/work/sources';
import type { WorkDetails } from '../src/work/details';
import type { Work, WorkJob } from '../src/work/types';
import { browserPage } from './browser-page';
import { memoryKeychain, temporaryHome } from './helpers';

browserPage();
const data = temporaryHome();
const files = temporaryHome();
const root = realpathSync(files.home);
let app: ReturnType<typeof openApp>;
const call = <T,>(method: string, path: string, body?: unknown) => dispatch(app.routes, new Request(`http://localhost${path}`, {
  method, ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
})) as Promise<T>;
const work = () => call<Work>('GET', '/api/work');
const act = (id: string, action: string) => call<Work>('POST', '/api/work', { id, action });
const put = (path: string, text: string) => { mkdirSync(join(root, path, '..'), { recursive: true }); writeFileSync(join(root, path), text); };

beforeAll(() => {
  app = openApp(data.home, { keychain: memoryKeychain(), logsPath: ':memory:' });
  put('Factory/a.md', 'The press runs at night.');
  put('Factory/b.md', 'The press is oiled on Fridays.');
  put('Factory/c.mp4', 'x');
  put('Harbour/d.md', 'Boats leave at six.');
});
afterAll(() => { app.close(); data.cleanup(); files.cleanup(); });

test('a folder is a job from the moment it is added until it is read, with what is known of it', async () => {
  expect(await work()).toEqual({ jobs: [], files: { read: 0, unread: 0 } });
  await call('POST', '/api/mind/sources', { paths: [join(root, 'Factory')] });
  await call('POST', '/api/mind/sources', { paths: [join(root, 'Harbour')] });
  const [first] = (await work()).jobs;
  expect(first).toMatchObject({ kind: 'read', state: 'waiting', why: 'soon' });
  expect(first).not.toHaveProperty('total');

  const seen: WorkJob[][] = [];
  await app.mind.sources.scan(new AbortController().signal, () => seen.push(readingWork(app.mind).jobs()));
  const factory = seen.flat().filter(({ name }) => name === 'Factory');
  expect(factory.filter(({ state }) => state === 'working').map(({ done, total }) => [done, total])).toEqual([[0, 3], [1, 3], [2, 3]]);
  // Nobody can say how long three files take, so nothing is said.
  expect(factory.some((job) => 'secondsLeft' in job)).toBe(false);
  expect(seen[0]!.find(({ name }) => name === 'Harbour')).toMatchObject({ state: 'waiting', why: 'turn' });
  expect(await work()).toEqual({ jobs: [], files: { read: 3, unread: 1 } });
});

test('one folder can be paused and goes on where it was, and so can everything', async () => {
  const id = app.mind.sources.list().find(({ name }) => name === 'Factory')!.id;
  put('Factory/e.md', 'A new shift begins.');
  put('Factory/f.md', 'The old shift ends.');
  await app.mind.sources.scan(new AbortController().signal, (_, at) => { if (at === 0) app.mind.sources.pause(id, true); });
  const stopped = (await work()).jobs;
  expect(stopped).toMatchObject([{ id: `read:${id}`, state: 'paused', done: 4, total: 5, can: ['resume'] }]);
  app.mind.configure({ running: false });
  expect((await work()).jobs.map(({ kind, state }) => [kind, state])).toEqual([['read', 'paused'], ['mind', 'paused']]);
  // The button of one folder never switches everything on: that can cost money, and it does not say so.
  expect((await work()).jobs[0]!.can).toEqual([]);
  await act(`read:${id}`, 'resume');
  expect(app.mind.settings().running).toBe(false);
  await act('mind', 'resume');
  expect(app.mind.settings().running).toBe(true);
  expect((await work()).jobs).toMatchObject([{ id: `read:${id}`, state: 'paused', can: ['resume'] }]);
  await act(`read:${id}`, 'resume');
  expect((await work()).jobs.map(({ state }) => state)).not.toContain('paused');
  await app.mind.sources.scan(new AbortController().signal, () => {});
  expect(await work()).toEqual({ jobs: [], files: { read: 5, unread: 1 } });
});

test('the list says why files were not read, opens them again, and what ended lately', async () => {
  const details = () => call<WorkDetails>('GET', '/api/work/details');
  const factory = app.mind.sources.list().find(({ name }) => name === 'Factory')!.id;
  const { problems, ended } = await details();
  expect(problems).toEqual([{ reason: 'data_media_needs_setup', n: 1, again: 1 }]);
  // Newest first, with one line for each look through a folder.
  expect(ended[0]).toMatchObject({ kind: 'read', name: 'Factory', source: factory });
  expect(ended.map(({ at }) => at)).toEqual(ended.map(({ at }) => at).sort((a, b) => b - a));
  expect(ended.reduce((sum, { added = 0 }) => sum + added, 0)).toBe(5);

  app.store.db.query("UPDATE mind_files SET reason = 'data_file_invalid' WHERE path = 'c.mp4'").run();
  await call('POST', '/api/work/again', { reason: 'data_file_invalid' });
  await app.mind.run(true);
  expect((await details()).problems).toEqual([{ reason: 'data_media_needs_setup', n: 1, again: 1 }]);
  await expect(call('POST', '/api/work/again', { reason: "x' OR 1" })).rejects.toMatchObject({ code: 'invalid_request' });

  app.mind.sources.pause(factory, true);
  expect((await details()).problems).toMatchObject([{ again: 0 }]);
  app.mind.sources.pause(factory, false);
});

test('a job that is over when the click arrives changes nothing, and an unknown action is refused', async () => {
  expect((await act('read:gone', 'pause')).jobs).toEqual([]);
  await expect(act('read:gone', 'erase')).rejects.toMatchObject({ code: 'invalid_request' });
});

test('work that a model could do says why it waits, and nothing is said while the person did not ask for it', async () => {
  expect((await work()).jobs).toEqual([]);
  app.mind.configure({ ai: true });
  expect((await work()).jobs).toMatchObject([{ kind: 'summary', state: 'attention', why: 'needs_model' }]);
  app.mind.configure({ ai: false });
  expect((await work()).jobs).toEqual([]);
});

test('a source that fails does not hide the others, and a failure can be put away until another one comes', () => {
  let why = 'mind_missing';
  const done: string[] = [];
  const board = new WorkBoard().add(
    { jobs: () => { throw new Error('broken'); } },
    { jobs: () => [{ id: 'one', kind: 'read', state: 'attention', why, can: ['retry'] }], act: (id, action) => done.push(`${action} ${id}`) },
  );
  expect(board.jobs()[0]!.can).toEqual(['retry', 'close']);
  board.act('one', 'pause');
  board.act('one', 'retry');
  expect(done).toEqual(['retry one']);
  board.act('one', 'close');
  expect(board.jobs()).toEqual([]);
  why = 'mind_no_access';
  expect(board.jobs()).toHaveLength(1);
});

test('a download is a job with its size once that is known, and can be stopped', async () => {
  const jobs = new LocalJobs();
  const board = new WorkBoard().add(downloadWork('model', jobs));
  let tell!: (completed: number, total?: number) => void;
  jobs.start('ollama', ({ signal, report }) => { tell = (completed, total) => report({ completed, total }); return new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason))); }, { model: 'gemma4:e4b' });
  expect(board.jobs()).toEqual([{ id: 'model:ollama', kind: 'model', state: 'working', name: 'gemma4:e4b', can: ['stop'] }]);
  tell(30, 120);
  expect(board.jobs()[0]).toMatchObject({ done: 30, total: 120, unit: 'bytes' });
  board.act('model:ollama', 'stop');
  await Bun.sleep(0);
  expect(board.jobs()).toEqual([]);
});

const read: WorkJob = { id: 'read:1', kind: 'read', name: 'Factory', state: 'working', unit: 'files', done: 113, total: 150, secondsLeft: 62 };

test('the sign stands for what goes on first, then for what needs the person', () => {
  const turning: WorkJob = { id: 'think', kind: 'summary', state: 'working' };
  const bad: WorkJob = { id: 'a', kind: 'read', state: 'attention', why: 'mind_missing' };
  const paused: WorkJob = { id: 'mind', kind: 'mind', state: 'paused' };
  expect(firstJob([paused, bad, turning, read])).toBe(read);
  expect(firstJob([paused, bad])).toBe(bad);
  expect(firstJob([])).toBeUndefined();
  expect([percentDone(read), percentDone(turning), percentDone({ done: 999, total: 1_000 }), percentDone({ done: 5, total: 5 })]).toEqual([75, undefined, 99, 100]);
  expect([signOf(read, true, undefined), signOf(undefined, true, undefined), signOf(undefined, false, undefined)]).toEqual(['working', 'done', 'idle']);
  // The green check: only when it is known that every file was read and nothing is left to do.
  expect([signOf(undefined, false, { read: 3, unread: 0 }), signOf(undefined, false, { read: 3, unread: 1 }), signOf(read, false, { read: 3, unread: 0 })]).toEqual(['current', 'idle', 'working']);
});

test('the words say how far it is, and never "Up to date" while a file was not read', () => {
  const says = (language: 'en' | 'vi', make: (words: ReturnType<typeof useWorkWords>) => string) => {
    let said = '';
    function Say() { said = make(useWorkWords()); return null; }
    Object.defineProperty(navigator, 'language', { value: language, configurable: true });
    renderToStaticMarkup(<I18nProvider><Say /></I18nProvider>);
    return said;
  };
  expect(says('en', (words) => words.says(read))).toBe('Reading Factory: 113 of 150 files, about 1 minute left');
  expect(says('vi', (words) => words.says(read))).toBe('Đang đọc Factory: 113 trên 150 tệp, còn khoảng 1 phút');
  expect(says('en', (words) => words.says({ ...read, state: 'paused' }))).toBe('Reading Factory: paused, 113 of 150 files');
  expect(says('en', (words) => words.says({ id: 'think', kind: 'summary', state: 'waiting', why: 'needs_model' }))).toBe('Writing the big picture: waits for a model');
  expect(says('en', (words) => words.says({ id: 'think', kind: 'summary', state: 'working' }))).toBe('Writing the big picture');
  expect(says('en', (words) => words.quiet({ read: 113, unread: 37 }))).toBe('113 of 150 files read, 37 not read');
  expect(says('vi', (words) => words.quiet({ read: 113, unread: 37 }))).toBe('Đã đọc 113 trên 150 tệp, 37 tệp chưa đọc được');
  expect(says('en', (words) => words.quiet({ read: 113, unread: 0 }))).toBe('Up to date');
});
