import { afterEach, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { openApp } from '../src/app';
import { FileGoes } from '../src/chat-files/goes';
import type { AddedOriginal, Goes } from '../src/chat-files/types';
import { RawStore } from '../src/data/raw-store';
import { dispatch } from '../src/server/router';
import { goesWords } from '../src/ui/lib/files-go';
import { en, type MessageKey } from '../src/ui/i18n/en';
import { vi } from '../src/ui/i18n/vi';
import { fakeStudio, MODEL } from './fake-lm-studio';
import { memoryKeychain, temporaryHome } from './helpers';
import { png } from './picture-files';

const cleanup: (() => void)[] = [];
afterEach(() => { while (cleanup.length) cleanup.pop()!(); });
const GOOGLE = { provider: 'google', model: 'gemini-embedding-2' };
const words = (goes: Goes, language: 'en' | 'vi' = 'en') => goesWords(goes, (key: MessageKey, values = {}) =>
  Object.entries(values).reduce((text, [name, value]) => text.replaceAll(`{${name}}`, String(value)), (language === 'en' ? en : vi)[key]), language);

function setup(settings: Record<string, string> = {}, reads = false, sees = false) {
  const { home, cleanup: remove } = temporaryHome();
  const app = openApp(home, { keychain: memoryKeychain(), logsPath: ':memory:', localFetch: fakeStudio({}).fetcher, fetch: async () => new Response('no', { status: 500 }) });
  cleanup.push(remove, app.close);
  const set = (values: Record<string, string>) => { for (const [key, value] of Object.entries(values)) app.store.setSetting(key, value); };
  set({ 'default.ask.provider': 'lmstudio', 'default.ask.model': MODEL, 'mind.ai': 'false', 'embeddings.provider': 'off', ...settings });
  const call = <T>(path: string, method = 'GET', body?: unknown) => dispatch(app.routes, new Request(`http://localhost${path}`, { method, headers: { 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) })) as Promise<T>;
  const goes = (files: string[], provider = 'lmstudio', model = MODEL) => call<Goes>(`/api/chat-files/goes?${new URLSearchParams([['provider', provider], ['model', model], ...files.map((file) => ['file', file])])}`);
  /** The same on a computer with or without a program that reads pictures. */
  const of = (files: string[]) => new FileGoes({ store: app.store, raw: new RawStore(home, app.store), generation: app.generation, embeddings: { readers: () => [] }, mind: { readers: () => [] }, reads: () => reads,
    pictures: { to: async (provider, model) => sees ? { provider, model, place: 'cloud' } : undefined, listed: () => undefined } })
    .of({ provider: 'anthropic', model: 'any' }, files);
  const add = (name: string, bytes: Uint8Array) => call<AddedOriginal>('/api/chat-files', 'POST', { name, data: Buffer.from(bytes).toString('base64'), locale: 'en' });
  return { app, set, call, goes, of, add };
}

test('nothing is said to stay here unless the answer, the index and the background are all on this computer', async () => {
  const { goes, set } = setup();
  const said = await goes(['document']);
  expect(said.receivers).toEqual([]);
  expect(words(said)).toStartWith('With this question, nothing goes to the internet.');

  // A model on this computer that answers, and an index on the internet.
  set({ 'embeddings.provider': GOOGLE.provider, 'embeddings.model': GOOGLE.model, 'embeddings.cloud': JSON.stringify(GOOGLE) });
  const index = await goes(['document']);
  expect(index.receivers).toEqual([{ label: expect.stringContaining('Google'), place: 'cloud', uses: ['search'] }]);
  expect(words(index)).toMatch(/^The text in them goes to Google[^(]* \(search\), with anything added to it in Library\./);
  expect(words(index)).not.toContain('nothing goes');
  expect(words(index, 'vi')).toMatch(/^Chữ trong tệp và phần đã thêm trong Library được gửi tới Google[^(]* \(tìm kiếm\)\./);
});

test('an index that is only being built counts too, and one nobody agreed to does not', async () => {
  const { goes, set } = setup({ 'embeddings.next': JSON.stringify({ ...GOOGLE, from: { provider: 'off', model: '' } }) });
  expect((await goes(['document'])).receivers).toMatchObject([{ place: 'cloud', uses: ['search'] }]);
  set({ 'embeddings.next': 'null', 'embeddings.provider': GOOGLE.provider, 'embeddings.model': GOOGLE.model });
  expect((await goes(['document'])).receivers).toEqual([]);
});

test('with a cloud model that answers, the index and the background are named as well', async () => {
  const { goes, set } = setup({ 'embeddings.provider': GOOGLE.provider, 'embeddings.model': GOOGLE.model, 'embeddings.cloud': JSON.stringify(GOOGLE) });
  set({ 'mind.ai': 'true', 'default.ask.provider': 'anthropic', 'default.ask.model': 'claude-sonnet-5-6' });
  const { receivers } = await goes(['document'], 'openai', 'gpt-6.3-astra');
  expect(receivers.map(({ uses }) => uses)).toEqual([['answer'], ['search'], ['reading']]);
  expect(words({ receivers, files: [{ picture: false, part: 'text' }], reads: false })).toMatch(/goes to OpenAI \(answer\), Google[^(]* \(search\), and Anthropic[^(]* \(background reading\), with anything added to it in Library\./);
  // One who gets it for two reasons is named once.
  expect((await goes(['document'], 'anthropic', 'claude-sonnet-5-6')).receivers.map(({ uses }) => uses)).toEqual([['answer', 'reading'], ['search']]);
  set({ 'mind.ai': 'false' });
  expect((await goes(['document'], 'openai', 'gpt-6.3-astra')).receivers.map(({ uses }) => uses)).toEqual([['answer'], ['search']]);
});

test('a local program on another computer, or one that passes the work to its cloud, is not this computer', async () => {
  const { goes, set } = setup({ 'local.lmstudio.baseURL': 'http://192.168.1.20:1234/v1' });
  const network = await goes(['document']);
  expect(network.receivers).toMatchObject([{ place: 'network', uses: ['answer'] }]);
  expect(words(network)).toContain('on your network (answer)');
  expect((await goes(['document'], 'ollama', 'gpt-oss:120b-cloud')).receivers).toMatchObject([{ place: 'cloud', uses: ['answer'] }]);
  expect((await goes(['document'], 'nobody', 'x')).receivers).toEqual([{ label: 'nobody', place: 'cloud', uses: ['answer'] }]);
  set({ 'local.lmstudio.baseURL': 'http://127.0.0.1:1234/v1', 'embeddings.provider': 'ollama', 'embeddings.model': 'embed:cloud' });
  // Search sends nothing to a model that Ollama runs on its own servers.
  expect((await goes(['document'])).receivers).toEqual([]);
});

test('a picture that is in Library with text is never said to send only its name', async () => {
  const { app, of, add } = setup();
  const bytes = png(40, 30);
  const waiting = `picture:${createHash('sha256').update(bytes).digest('hex')}`;
  expect(await of([waiting])).toMatchObject({ files: [{ picture: true, part: 'name' }] });
  expect(words(await of([waiting]))).toStartWith('This model cannot look at pictures in Lumen. Only the names go to Anthropic');
  const { original } = await add('oven.png', bytes);
  if (!app.store.getRecord(original.record).data.text) expect((await of([waiting, `record:${original.record}`])).files.map(({ part }) => part)).toEqual(['name', 'name']);

  // Somebody wrote into its record since.
  app.store.updateRecord(original.record, { ...app.store.getRecord(original.record).data, text: 'The oven costs 4200 euros.' });
  const said = await of([waiting, `record:${original.record}`]);
  expect(said.files).toEqual([{ picture: true, part: 'saved' }, { picture: true, part: 'saved' }]);
  expect(words(said)).toContain('A picture here is already in Library, so the text saved with it goes to Anthropic');
  expect(words(said)).not.toContain('Only the names');
  expect(words(await of([waiting, 'document']))).toContain('So does the text saved with a picture');
});

test('where pictures are read here, their words count as text', async () => {
  const { of } = setup({}, true);
  expect(await of([`picture:${'0'.repeat(64)}`])).toMatchObject({ reads: true, files: [{ picture: true, part: 'text' }] });
});

test('more files than fit, or names that are none, are refused or read as nothing known', async () => {
  const { goes } = setup();
  await expect(goes(Array(6).fill('document'))).rejects.toMatchObject({ code: 'invalid_request' });
  await expect(goes(['x'.repeat(201)])).rejects.toMatchObject({ code: 'invalid_request' });
  expect((await goes(['record:gone', 'picture:'])).files).toEqual([{ picture: false, part: 'name' }, { picture: true, part: 'name' }].map((file) => expect.objectContaining({ picture: file.picture })));
});

test('the row names who gets the picture itself, and does not call that only a name', async () => {
  const waiting = `picture:${'0'.repeat(64)}`;
  const one = await setup({}, false, true).of([waiting]);
  expect(one.pictures).toEqual({ provider: 'anthropic', model: 'any', place: 'cloud' });
  expect(words(one)).toBe('The picture and its name go to Anthropic. It gets a smaller copy without place, date or camera. Also saved in Library.');
  expect(words(one, 'vi')).toStartWith('Ảnh và tên tệp được gửi tới Anthropic.');
  // The index for search only gets the name.
  expect(words({ ...one, receivers: [...one.receivers, { label: 'Google', place: 'cloud', uses: ['search'] }] })).toContain('Only the names go to Google (search).');
  expect(words({ ...one, receivers: [] })).toStartWith('The model on this computer looks at the picture. With this question, nothing goes to the internet.');
  expect(words(await setup({}, false, true).of([waiting, waiting, 'document']))).toStartWith('The pictures and their names go to Anthropic. It gets a smaller copy without place, date or camera. The text in them goes to Anthropic (answer), with anything added to it in Library.');
  // Without a picture nobody is asked whether the model sees.
  expect((await setup({}, false, true).of(['document'])).pictures).toBeUndefined();
});

test('a PDF whose text alone goes along says that the words of its scanned pages go too', () => {
  const goes = (scans: boolean): Goes => ({ receivers: [{ label: 'Claude', place: 'cloud', uses: ['answer'] }], files: [{ picture: false, part: 'text', native: { kind: 'pdf', goes: false } }], reads: scans, ...(scans && { scans: true }) });
  expect(words(goes(true))).toBe('The text of a PDF includes the words Lumen reads on scanned pages, but not its pictures. The text in them goes to Claude (answer), with anything added to it in Library. Also saved in Library.');
  expect(words(goes(true), 'vi')).toContain('chữ Lumen đọc từ các trang quét');
  expect(words(goes(false))).toStartWith('Only the text of a PDF is read here');
  // The PDF itself goes, so there is nothing to add.
  const whole = goes(true);
  expect(words({ ...whole, files: [{ ...whole.files[0]!, native: { kind: 'pdf', goes: true } }] })).not.toContain('scanned');
});
