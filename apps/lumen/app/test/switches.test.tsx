import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { openApp } from '../src/app';
import { fitting, nativeOf } from '../src/chat-files/native';
import { CHANGES_SETTING } from '../src/chat-changes/types';
import type { ChatTurn } from '../src/chat/types';
import type { CatalogModel } from '../src/model-catalog/types';
import { dispatch } from '../src/server/router';
import { startServer } from '../src/server/server';
import { type Switch, SWITCHES } from '../src/switches';
import { PdfView } from '../src/ui/components/files/pdf-view';
import { NextQuestions } from '../src/ui/components/next-questions';
import { SaveButton, type Saving } from '../src/ui/components/samples/save-pack';
import { PDF_FRAME } from '../src/ui/files/pdf-frame';
import { PDF_WORKER } from '../src/ui/files/pdf-limits';
import { I18nProvider } from '../src/ui/i18n';
import { canGrow, useGrowDataset } from '../src/ui/lib/grow-dataset';
import { nextQuestionsQuery } from '../src/ui/mind-api';
import { pretendBrowser } from './benchmark-sample';
import { closeAll, open, wire } from './fixtures/answer-wire';
import { memoryKeychain, temporaryHome } from './helpers';
import { carries, samplePackOf } from './sample-pack';

const switches = SWITCHES as Record<Switch, boolean>;
const before = { ...SWITCHES };
const cleanup: (() => void)[] = [];
afterEach(() => { Object.assign(switches, before); closeAll(); while (cleanup.length) cleanup.pop()!(); });
/** What a setting, a link or a request could try to turn a part on with. */
const TRIES = (name: Switch) => [name, `switches.${name}`, `switch.${name}`, `features.${name}`];

test('nothing but the one file decides, and nothing writes to it', () => {
  const source = join(import.meta.dir, '../src');
  const users = readdirSync(source, { recursive: true }).map(String).filter((path) => /\.tsx?$/.test(path) && readFileSync(join(source, path), 'utf8').includes('SWITCHES')).filter((path) => path !== 'switches.ts');
  expect(users.length).toBeGreaterThan(4);
  const allowed = new RegExp(`^(?: \\} from|\\.(?:${Object.keys(SWITCHES).join('|')})\\b(?! *=[^=]))`);
  for (const path of users) {
    const uses = readFileSync(join(source, path), 'utf8').split('SWITCHES').slice(1).map((rest) => rest.slice(0, 40));
    for (const use of uses) expect([path, allowed.test(use)]).toEqual([path, true]);
  }
  expect(readFileSync(join(source, 'switches.ts'), 'utf8')).not.toMatch(/import|process|env|Setting\(/);
});

test('files go as their words only, whatever the model takes', () => {
  const model = { model: 'gemini-3.8-flash', capabilities: ['vision', 'file-input'] } as unknown as CatalogModel;
  switches.nativeFiles = true;
  expect(nativeOf('google', model)).toEqual(['pdf', 'audio', 'video']);
  switches.nativeFiles = false;
  for (const maker of ['google', 'anthropic', 'openai']) expect(nativeOf(maker, model)).toEqual([]);
  // The one that sends them asks `nativeOf` each time, so what the page was told before does not count.
  expect(fitting('google', [{ kind: 'pdf', bytes: 1 }], 1_000_000)).toEqual([true]);
  expect(readFileSync(join(import.meta.dir, '../src/chat-files/pictures.ts'), 'utf8')).toContain('now.takes?.includes(kind)');
});

function drawn(client: QueryClient, node: ReactNode) {
  const restore = pretendBrowser('en');
  try { return renderToStaticMarkup(<QueryClientProvider client={client}><I18nProvider>{node}</I18nProvider></QueryClientProvider>); } finally { restore(); }
}

test('a PDF shows its words instead of its pages, and the address of the reader gives nothing', async () => {
  const client = new QueryClient();
  let loaded = 0;
  const view = (words?: ReactNode) => drawn(client, <PdfView load={async () => { loaded += 1; return new ArrayBuffer(0); }} name="a.pdf" words={words} />);
  const assets = { [PDF_FRAME]: { body: 'frame', type: 'text/html' }, [PDF_WORKER]: { body: 'worker', type: 'text/javascript' }, '/assets/app.js': { body: 'app', type: 'text/javascript' } };
  const server = startServer({ port: 0, token: crypto.randomUUID(), routes: [], assets });
  cleanup.push(() => void server.stop(true));
  const status = async (path: string) => (await fetch(`http://127.0.0.1:${server.port}${path}`)).status;
  switches.pdfPages = true;
  expect(await Promise.all([PDF_FRAME, PDF_WORKER, '/assets/app.js'].map(status))).toEqual([200, 200, 200]);
  switches.pdfPages = false;
  expect(view(<p>What was read</p>)).toBe('<p>What was read</p>');
  expect(view()).toContain('role="status"');
  expect(loaded).toBe(0);
  expect(await Promise.all([PDF_FRAME, PDF_WORKER, `${PDF_FRAME}?pdfPages=true`, '/assets/app.js'].map(status))).toEqual([404, 404, 404, 200]);
});

test('no request is made for a first message, also when the page or a setting asks for one', async () => {
  const bodies: string[] = [];
  const ask = async (on: boolean) => {
    switches.opening = on;
    bodies.length = 0;
    const opened = await open('google', (init) => {
      bodies.push(String(init.body));
      const line = wire('google');
      line.start(); line.say('An answer.'); line.end();
      return line.response();
    });
    opened.app.store.setSetting(CHANGES_SETTING, 'false');
    for (const name of TRIES('opening')) opened.app.store.setSetting(name, 'true');
    const events = await (await opened.send('standard', { opening: true })).until();
    return { firsts: bodies.filter((body) => body.includes('Name what has to be looked up for it')).length, shown: events.filter(({ type }) => type === 'opening').length };
  };
  expect((await ask(true)).firsts).toBe(1);
  expect(await ask(false)).toEqual({ firsts: 0, shown: 0 });
});

test('a sample collection is saved nowhere, and nobody is asked for a folder', async () => {
  switches.packSave = false;
  const temporary = temporaryHome();
  let asked = 0;
  const app = openApp(temporary.home, { keychain: memoryKeychain(), logsPath: ':memory:', samples: carries([samplePackOf()]), picker: async () => { asked += 1; return null; } });
  cleanup.push(temporary.cleanup, app.close);
  for (const name of TRIES('packSave')) app.store.setSetting(name, 'true');
  const save = (query = '') => dispatch(app.routes, new Request(`http://localhost/api/samples/save${query}`, { method: 'POST', body: '{"locale":"en","id":"garden"}', headers: { 'content-type': 'application/json' } })) as Promise<unknown>;
  for (const query of ['', '?packSave=true']) await expect(save(query)).rejects.toMatchObject({ code: 'not_found' });
  expect(asked).toBe(0);
  const button = () => drawn(new QueryClient(), <SaveButton save={{ isPending: false } as Saving} />);
  expect(button()).toBe('');
  switches.packSave = true;
  expect(button()).toContain('<button');
});

test('no field and no choice is added in place, also from a window that was open before', async () => {
  const own = { id: 'own', kind: 'dataset' } as const;
  const usual = globalThis.fetch;
  const sent: string[] = [];
  globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
    sent.push(`${init?.method ?? 'GET'} ${new URL(String(input), 'http://localhost').pathname}`);
    return Response.json({ option: 'Done' });
  }) as unknown as typeof fetch;
  cleanup.push(() => { globalThis.fetch = usual; });
  let grow!: ReturnType<typeof useGrowDataset>;
  const Window = () => { grow = useGrowDataset(); return null; };
  switches.growInPlace = true;
  drawn(new QueryClient(), <Window />);
  expect(canGrow(own)).toBe(true);
  await grow.option('own', 'state', 'Done');
  expect(sent).toEqual(['POST /api/collections/own/fields/state/options']);
  sent.length = 0;
  const temporary = temporaryHome();
  const app = openApp(temporary.home, { keychain: memoryKeychain(), logsPath: ':memory:' });
  cleanup.push(temporary.cleanup, app.close);
  for (const name of TRIES('growInPlace')) app.store.setSetting(name, 'true');
  const { id } = app.store.createCollection({ name: 'Own', fields: [{ key: 'state', label: 'State', type: 'choice', options: ['New'] }] });
  const post = (path: string, body: object) => dispatch(app.routes, new Request(`http://localhost/api/collections/${id}/${path}`, { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } })) as Promise<unknown>;
  expect(await post('fields/state/options', { name: 'Done' })).toEqual({ option: 'Done' });
  const before = app.store.getCollection(id).fields;
  switches.growInPlace = false;
  expect(canGrow(own)).toBe(false);
  await expect(grow.option('own', 'state', 'Later')).rejects.toMatchObject({ code: 'not_found' });
  await expect(grow.field('own', { label: 'Size', type: 'text' })).rejects.toMatchObject({ code: 'not_found' });
  expect(sent).toEqual([]);
  // The server refuses it too, for a window of another tab or version.
  await expect(post('fields/state/options', { name: 'Later' })).rejects.toMatchObject({ code: 'not_found' });
  await expect(post('fields', { label: 'Size', type: 'text' })).rejects.toMatchObject({ code: 'not_found' });
  expect(app.store.getCollection(id).fields).toEqual(before);
});

test('no questions stand under an answer, not even those the page still knows', async () => {
  const client = new QueryClient();
  client.setQueryData(nextQuestionsQuery('en', 'one', { kind: 'all' }).queryKey, [{ id: '1', text: 'Which one is right?', from: ['1'], files: true, names: ['Register'] }]);
  const under = () => drawn(client, <NextQuestions turn={{ id: 'one', sources: [{}] } as unknown as ChatTurn} scope={{ kind: 'all' }} onChoose={() => {}} />);
  switches.nextQuestions = true;
  expect(under()).toContain('Which one is right?');
  switches.nextQuestions = false;
  expect(under()).toBe('');
  const temporary = temporaryHome();
  const app = openApp(temporary.home, { keychain: memoryKeychain(), logsPath: ':memory:' });
  cleanup.push(temporary.cleanup, app.close);
  for (const name of TRIES('nextQuestions')) app.store.setSetting(name, 'true');
  const asked: string[] = [];
  app.mind.asking.after = ((turn: string) => { asked.push(turn); return []; }) as unknown as typeof app.mind.asking.after;
  expect(await dispatch(app.routes, new Request('http://localhost/api/mind/questions?locale=en&turn=one&nextQuestions=true'))).toEqual([]);
  expect(asked).toEqual([]);
});
