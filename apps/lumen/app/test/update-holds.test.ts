import { QueryClient } from '@tanstack/react-query';
import { afterEach, beforeEach, expect, test } from 'bun:test';
import { openApp } from '../src/app';
import type { Fetch } from '../src/net/pinned-fetch';
import { dispatch } from '../src/server/router';
import { closeBubble, setBubbleDraft } from '../src/ui/bubble';
import { chatSession, clearUnsent, draftedChat, keepUnsent } from '../src/ui/components/conversation-session';
import { restart } from '../src/ui/lib/restart';
import { holdup, watchWork } from '../src/ui/lib/unsaved-work';
import { unsentMessage } from '../src/ui/lib/unsent';
import { LocalSpeech } from '../src/voice/local-speech';
import type { Directory, LocalProject } from '../src/workspaces/catalog';
import type { Held } from '../src/workspaces/held';
import { memoryKeychain, temporaryHome } from './helpers';

/** A model on this computer that answers only when it is let go. */
let release: (() => void)[] = [];
const server: Fetch = async (input, init) => {
  const { pathname } = new URL(input instanceof Request ? input.url : input);
  if (pathname === '/api/tags') return Response.json({ models: [{ name: 'pretend:8b' }] });
  await new Promise<void>((resolve, reject) => {
    release.push(resolve);
    init?.signal?.addEventListener('abort', () => reject(new DOMException('Stopped', 'AbortError')));
  });
  return new Response(null, { status: 500 });
};

let data: ReturnType<typeof temporaryHome>;
let app: ReturnType<typeof openApp>;
const before = { fetch: globalThis.fetch, document: globalThis.document, window: globalThis.window };
beforeEach(() => {
  data = temporaryHome();
  release = [];
  app = openApp(data.home, { keychain: memoryKeychain(), logsPath: ':memory:', localFetch: server });
});
afterEach(() => { app.close(); data.cleanup(); Object.assign(globalThis, before); });
const call = <T>(method: string, path: string, body?: unknown, project?: string) => dispatch(app.routes, new Request(`http://localhost/api/${path}`, {
  method, headers: { 'content-type': 'application/json', ...(project && { 'x-lumen-project': project }) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }),
})) as Promise<T>;
const held = () => call<Held[]>('GET', 'held');
const until = async (check: () => boolean | Promise<boolean>) => { for (let i = 0; i < 300 && !await check(); i++) await Bun.sleep(10); };

test('Fill in and a request about a record hold while they run, and finished drafts until they are answered', async () => {
  for (const [key, value] of [['default.ask.provider', 'ollama'], ['default.ask.model', 'pretend:8b'], ['embeddings.provider', 'off']]) app.store.setSetting(key!, value!);
  expect(await held()).toEqual([]);
  const [me] = app.store.createRecords('default-contacts', [{ name: 'Robin Vale', organisation: 'Fernlight Studio', note: 'Role: Lead designer\nPlans to open a second shop.' }], 'user');
  await call('PUT', 'mind/identity', { record: me!.id });
  await call('POST', 'profile/fill/start', { fields: ['role', 'goals'], locale: 'en' });
  expect(await held()).toEqual([{ why: 'filling', organization: false, project: null }, { why: 'drafts', organization: false, project: null }]);
  await call('POST', 'profile/fill/skip', { fields: ['role'] });
  await until(() => release.length > 0);
  for (const go of release.splice(0)) go();
  await app.profileFill.finished();
  expect(await held()).toEqual([]);
  await call('POST', `records/${me!.id}/guidance/generate`, { provider: 'ollama', model: 'pretend:8b', place: 'device', locale: 'en' });
  expect(await held()).toEqual([{ why: 'advice', project: null }]);
  await until(() => release.length > 0);
  for (const go of release.splice(0)) go();
  await until(async () => !(await held()).length);
  expect(await held()).toEqual([]);
});

test('work of a project that is not open any more holds too', async () => {
  const work = await call<LocalProject>('POST', 'workspaces', { name: 'Research', project: 'North' });
  const record = await call<{ id: string }>('POST', 'collections/default-contacts/records', { data: { name: 'Robin Vale', organisation: 'Fernlight Studio', note: 'Role: Lead designer' } }, work.id);
  await call('PUT', 'mind/identity', { record: record.id }, work.id);
  await call('POST', 'profile/fill/start', { fields: ['role'], locale: 'en' }, work.id);
  expect(await held()).toEqual([{ why: 'drafts', organization: false, project: work.id }]);
  await call('POST', 'profile/fill/skip', { fields: ['role'] }, work.id);
  expect(await held()).toEqual([]);
});

test('a speech model that is being downloaded holds until it is here or stopped, also when the first project is deleted', async () => {
  const voice = temporaryHome();
  const speech = new LocalSpeech(voice.home, {
    supported: true, bundled: voice.home,
    // Like the real one it ends when it is stopped, also when that was before it began.
    download: async (_artifact, _path, _hosts, { signal }) => { while (!signal.aborted) await Bun.sleep(5); signal.throwIfAborted(); },
  });
  app.close();
  app = openApp(data.home, { keychain: memoryKeychain(), logsPath: ':memory:', localFetch: server, speech });
  try {
    const model = speech.status().models[0]!.id;
    const { current } = await call<{ current: string }>('GET', 'workspaces');
    expect(await held()).toEqual([]);
    await call('POST', 'voice/local', { consent: true, model });
    expect(await held()).toEqual([{ why: 'download', project: null }]);
    await call('DELETE', 'voice/local/download');
    await until(async () => !(await held()).length);
    expect(await held()).toEqual([]);
    const work = await call<LocalProject>('POST', 'workspaces', { name: 'Research', project: 'North' });
    const { workspaces } = await call<Directory>('GET', 'workspaces');
    const first = workspaces.flatMap(({ projects }) => projects).find(({ id }) => id === current)!;
    await call('POST', `workspaces/${current}/delete`, { name: first.name }, work.id);
    await call('POST', 'voice/local', { consent: true, model }, work.id);
    expect(await held()).toEqual([{ why: 'download', project: work.id }]);
  } finally {
    speech.close();
    voice.cleanup();
  }
});

test('a message in Chat holds after its page was left, also dictated, set aside or in a new chat; a question that failed does not', () => {
  // Other test files share these drafts and may have left some.
  for (let left = draftedChat(); left; left = draftedChat()) left.drop();
  clearUnsent();
  setBubbleDraft('');
  const session = chatSession('holds-1');
  const leave = session.watch(() => {});
  expect(unsentMessage()).toBeUndefined();
  session.compose((composer) => ({ ...composer, draft: { text: 'half a question' } }));
  expect(unsentMessage()).toEqual({ why: 'typing', at: 'page' });
  leave();
  expect(unsentMessage()).toEqual({ why: 'typing', at: 'chat', thread: 'holds-1' });
  // "Edit question" puts what was being written aside.
  session.compose((composer) => ({ ...composer, draft: { text: '' }, aside: { text: 'set aside' } }));
  expect(unsentMessage()).toEqual({ why: 'typing', at: 'chat', thread: 'holds-1' });
  session.compose(() => ({ draft: { text: ' ' }, failures: [{ id: 'x', question: 'Did not work', provider: 'p', model: 'm', phase: 'sending', text: '' }] }));
  expect(unsentMessage()).toBeUndefined();
  session.drop();
  keepUnsent('from a new chat');
  expect(unsentMessage()).toEqual({ why: 'typing', at: 'chat' });
  clearUnsent();
  setBubbleDraft('in the small window'); closeBubble();
  expect(unsentMessage()).toEqual({ why: 'typing', at: 'bubble' });
  setBubbleDraft('');
  expect(unsentMessage()).toBeUndefined();
});

test('what starts while the server answers is seen, and this project comes before another', async () => {
  let answer: Held[] = [], meanwhile = () => {}, unsent = false;
  Object.assign(globalThis, {
    window: globalThis, document: { addEventListener() {}, removeEventListener() {} },
    fetch: async () => { meanwhile(); return Response.json(answer); },
  });
  const stop = watchWork(new QueryClient(), () => unsent ? { why: 'typing', at: 'bubble' } : undefined);
  try {
    expect([window.lumenUnsaved!(), await window.lumenHolding!(), await holdup()]).toEqual([false, '', undefined]);
    meanwhile = () => { unsent = true; };
    expect(await window.lumenHolding!()).toBe('typing');
    expect(window.lumenUnsaved!()).toBe(true);
    unsent = false; meanwhile = () => {};
    answer = [{ why: 'drafts', organization: true, project: 'other' }, { why: 'reading', project: null }];
    expect(await holdup()).toEqual({ why: 'reading', project: null });
  } finally { stop(); }
  expect(await holdup()).toBeUndefined();
});

test('a deleted first project holds nothing, and once it is back it holds under its own address', async () => {
  const { current } = await call<{ current: string }>('GET', 'workspaces');
  const work = await call<LocalProject>('POST', 'workspaces', { name: 'Research', project: 'North' });
  const draft = async () => {
    const [me] = app.store.createRecords('default-contacts', [{ name: 'Robin Vale', organisation: 'Fernlight Studio', note: 'Role: Lead designer' }], 'user');
    await call('PUT', 'mind/identity', { record: me!.id }, current);
    await call('POST', 'profile/fill/start', { fields: ['role'], locale: 'en' }, current);
  };
  await draft();
  expect(await held()).toHaveLength(1);
  const { workspaces } = await call<Directory>('GET', 'workspaces');
  const first = workspaces.flatMap(({ projects }) => projects).find(({ id }) => id === current)!;
  await call('POST', `workspaces/${current}/delete`, { name: first.name }, work.id);
  expect(await held()).toEqual([]);
  await call('POST', `deleted-projects/${current}/restore`, {}, work.id);
  await draft();
  expect(await held()).toEqual([{ why: 'drafts', organization: false, project: null }]);
});

test('a press on Restart says why nothing happens yet: an answer is written, or nobody can tell', async () => {
  const { toast } = await import('@tuturuuu/ui/sonner');
  const before = globalThis.window;
  let pressed = 0;
  const bridge = { install: async () => { pressed += 1; return true; } };
  const says = async (answering: (() => Promise<boolean>) | undefined, vi: boolean, wait = 5) => {
    Object.assign(globalThis, { window: { lumenAnswering: answering } });
    const known = new Set(toast.getHistory());
    expect(await restart(bridge, vi)).toBe(true);
    await Bun.sleep(wait);
    return toast.getHistory().filter((each) => !known.has(each)).map((each) => (each as { title?: unknown }).title);
  };
  try {
    expect(await says(async () => false, false)).toEqual([]);
    expect(await says(async () => true, false)).toEqual(['Lumen restarts as soon as your answer is written.']);
    // The service says nothing at all.
    expect(await says(() => new Promise(() => {}), false, 2_200)).toEqual(['Lumen cannot tell yet whether an answer is being written, so it waits before it restarts.']);
    expect(await says(undefined, true)).toEqual(['Lumen chưa xác định được có câu trả lời nào đang viết dở hay không. Lumen sẽ đợi rồi mới khởi động lại.']);
    expect(pressed).toBe(4);
  } finally { Object.assign(globalThis, { window: before }); }
});
