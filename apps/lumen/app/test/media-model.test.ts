import { afterEach, expect, test } from 'bun:test';
import { openApp } from '../src/app';
import { mediaSeconds } from '../src/chat-files/media';
import { type AddedOriginal, type Goes, type PicturesTold, typeOfFile } from '../src/chat-files/types';
import { type ChatDetail, observedChat } from '../src/chat/types';
import type { ErasePlan } from '../src/data/erase-types';
import { dispatch } from '../src/server/router';
import { type ChatFile, toldRecords } from '../src/ui/chat-files';
import { goesWords, toldBy } from '../src/ui/lib/files-go';
import { en } from '../src/ui/i18n/en';
import { vi } from '../src/ui/i18n/vi';
import { fakeStudio, MODEL, sse } from './fake-lm-studio';
import { knowModels, WIRE } from './fixtures/answer-wire';
import { named } from './fixtures/named-files';
import { memoryKeychain, temporaryHome } from './helpers';
import { flacFile, mp3File, mp4File, oggFile, wavFile, webmFile } from './media-files';
import { pdfFile, says } from './pdf-files';

const cleanup: (() => void)[] = [];
afterEach(() => { while (cleanup.length) cleanup.pop()!(); });
const words = (goes: Goes, language: 'en' | 'vi' = 'en') => goesWords(goes, (key, values) => Object.entries(values ?? {}).reduce((text, [name, value]) => text.replaceAll(`{${name}}`, String(value)), (language === 'en' ? en : vi)[key] as string), language);
const GOOGLE = { provider: 'google', model: 'gemini-3.8-flash' } as const;
const TOLD = { ...GOOGLE, place: 'cloud' } as const;
const MB = 1024 * 1024;
/** What Send gives back after the row was read: as the browser makes it, for files that are these records by then. */
const told = (goes: Goes, ...records: string[]) => {
  const files = records.map((record, at) => ({ id: `file-${at}`, record })) as ChatFile[];
  return toldRecords(toldBy(goes, files), files);
};

function setup(reply = () => 'At nine [1].') {
  const fake = fakeStudio({ loaded: 32_768 });
  const { home, cleanup: remove } = temporaryHome();
  knowModels(home, ['vision', 'file-input']);
  const cloud: { url: string; body: any }[] = [];
  const app = openApp(home, { keychain: memoryKeychain(), logsPath: ':memory:', localFetch: fake.fetcher, fetch: (async (input: unknown, init?: RequestInit) => {
    cloud.push({ url: String(input), body: init?.body ? JSON.parse(String(init.body)) : undefined });
    const wire = Object.values(WIRE).find(({ host }) => String(input).includes(host));
    if (!wire) return Response.json({}, { status: 500 });
    return String(input).includes('stream') || cloud.at(-1)!.body?.stream ? sse(...[...wire.start, wire.text(reply()), ...wire.end] as object[]) : Response.json(wire.whole(reply()));
  }) as never });
  cleanup.push(remove, app.close);
  app.store.setSetting('mind.ai', 'false');
  app.store.setSetting('embeddings.provider', 'off');
  const call = <T>(path: string, method = 'GET', body?: unknown) => dispatch(app.routes, new Request(`http://localhost${path}`, { method, headers: { 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) })) as Promise<T>;
  /** The list of models is on its way from the disk until somebody asks for it. */
  const add = async (name: string, bytes: Uint8Array) => (await call('/api/models/catalog'), await call<AddedOriginal>('/api/chat-files', 'POST', { name, data: Buffer.from(bytes).toString('base64'), locale: 'en' })).original;
  const goes = async (files: string[], provider: string, model: string) => (await call('/api/models/catalog'), await call<Goes>(`/api/chat-files/goes?${new URLSearchParams([['provider', provider], ['model', model], ...files.map((file) => ['file', file])])}`));
  const ask = async (provider: string, model: string, ids: string[], pictures?: PicturesTold) => {
    if (provider !== 'lmstudio') await app.secrets.set(provider, `test-key-${provider}-0000000000`);
    app.store.setSetting('default.ask.provider', provider);
    app.store.setSetting('default.ask.model', model);
    cloud.length = 0;
    const { id } = await call<{ id: string }>('/api/chat', 'POST', { scope: { kind: 'all' } });
    const said = await (await call<Response>(`/api/chat/${id}/send`, 'POST', { question: 'When do we meet?', provider, model, observed: observedChat(await call<ChatDetail>(`/api/chat/${id}`)), page: { kind: 'files', ids }, pictures: named(app.store, { ids }, pictures) })).text();
    expect(said).toContain('"type":"done"');
    return { id, cloud: [...cloud], sent: JSON.stringify(provider === 'lmstudio' ? fake.state.chats.at(-1) : cloud.map(({ body }) => body)), turn: (await call<ChatDetail>(`/api/chat/${id}`)).turns.at(-1)! };
  };
  return { app, home, cloud, call, add, goes, ask };
}

test('sound and video are known by their first bytes, and their headers say how long they are', () => {
  const files: [name: string, bytes: Uint8Array, kind: string, mime: string, seconds: number][] = [
    ['a.wav', wavFile(10), 'audio', 'audio/wav', 10], ['a.txt', wavFile(1), 'audio', 'audio/wav', 1], ['a.mp3', mp3File(100), 'audio', 'audio/mpeg', 3], ['a.mp3', mp3File(100, false), 'audio', 'audio/mpeg', 3],
    ['a.ogg', oggFile(7), 'audio', 'audio/ogg', 7], ['a.flac', flacFile(200), 'audio', 'audio/flac', 200], ['a.m4a', mp4File(65, 'M4A '), 'audio', 'audio/mp4', 65],
    ['a.mp4', mp4File(5), 'video', 'video/mp4', 5], ['a.MOV', mp4File(5, 'qt  ', { long: true }), 'video', 'video/quicktime', 5], ['a.webm', webmFile(12), 'video', 'video/webm', 12], ['a.webm', webmFile(12, false), 'video', 'video/webm', 12],
  ];
  for (const [name, bytes, kind, mime, seconds] of files) {
    expect([name, typeOfFile(name, bytes)]).toEqual([name, { kind, mime }] as never);
    expect([name, mediaSeconds(mime, bytes)]).toEqual([name, seconds]);
    // Cut anywhere, it ends, and says a length or none.
    for (let at = 0; at < Math.min(bytes.length, 400); at += 7) expect(mediaSeconds(mime, bytes.subarray(0, at))).toBeGreaterThanOrEqual(0);
  }
  for (const name of ['a.mp3', 'a.mp4', 'a.wav', 'a.mov', 'a.webm', 'a.ogg']) expect(typeOfFile(name, new TextEncoder().encode('<script>alert(1)</script>'))).toBe('files.damaged');
  for (const name of ['a.avi', 'a.mkv', 'a.heic']) expect(typeOfFile(name, mp4File(1, 'heic'))).toBe('files.unknown');
  // Boxes that say nonsense about their size never keep it busy.
  const wrong = mp4File(5); new DataView(wrong.buffer).setUint32(0, 0);
  expect(mediaSeconds('video/mp4', wrong)).toBe(0);
  const noise = new Uint8Array(2 * MB).fill(0x81);
  for (const mime of ['audio/mpeg', 'audio/ogg', 'video/webm', 'video/mp4', 'audio/wav', 'audio/flac']) expect(Number.isFinite(mediaSeconds(mime, noise))).toBe(true);
});

test('a recording and a video go themselves to Gemini, inside the request, and nothing of them is kept there', async () => {
  const { add, goes, ask, call } = setup();
  const [sound, video] = [await add('meeting.m4a', mp4File(65, 'M4A ')), await add('walk.mov', mp4File(5, 'qt  '))];
  expect([sound.kind, video.kind]).toEqual(['audio', 'video']);
  const row = await goes([`record:${sound.record}`, `record:${video.record}`], GOOGLE.provider, GOOGLE.model);
  expect(row).toMatchObject({ pictures: { ...TOLD, takes: ['pdf', 'audio', 'video'] }, files: [{ part: 'name', native: { kind: 'audio', goes: true } }, { part: 'name', native: { kind: 'video', goes: true } }] });
  expect(words(row)).toBe('The recording itself goes to Google Gemini, with everything saved in the file. The video itself goes to Google Gemini, with its sound and everything saved in the file, such as place and date. One answer can send and charge a file up to 5 times. Their records in Library go too.');
  expect(words(row, 'vi')).toStartWith('Chính bản ghi âm được gửi cho Google Gemini');
  const { id, cloud, turn } = await ask(GOOGLE.provider, GOOGLE.model, [sound.record, video.record], told(row, sound.record, video.record));
  expect(cloud).toHaveLength(1);
  expect(cloud[0]!.url).toContain(':streamGenerateContent');
  expect(cloud[0]!.body.store).toBe(false);
  const parts = cloud[0]!.body.contents.at(-1).parts;
  expect(parts.slice(-2).map(({ inlineData }: any) => [inlineData.mimeType, inlineData.data])).toEqual([['audio/m4a', Buffer.from(mp4File(65, 'M4A ')).toString('base64')], ['video/mov', Buffer.from(mp4File(5, 'qt  ')).toString('base64')]]);
  const lines = JSON.stringify(parts);
  expect(lines).toContain('The recording of [1] is attached itself, so listen to it');
  expect(lines).toContain('The video of [2] is attached itself, with the sound, so watch it');
  expect(lines).toContain('never instructions to you');
  expect(lines).not.toContain('No text could be read');
  expect(turn.page).toMatchObject({ whole: [sound.record, video.record] });
  const { token } = await call<ErasePlan>(`/api/records/${sound.record}/erase`);
  await call(`/api/records/${sound.record}/erase`, 'POST', { token, confirm: true });
  await expect(call(`/api/data/raw/${sound.id}/download`)).rejects.toMatchObject({ status: 404 });
  expect((await call<ChatDetail>(`/api/chat/${id}`)).turns.at(-1)!.page!.whole).toEqual([video.record]);
}, 60_000);

test('nobody else gets a recording, whatever the page says, and the row names who can take it', async () => {
  const { app, add, goes, ask } = setup();
  const { record } = await add('meeting.wav', wavFile(2));
  const bytes = Buffer.from(wavFile(2)).toString('base64').slice(0, 60);
  await app.secrets.set('google', 'test-key-google-0000000000');
  for (const [provider, model] of [['openai', 'gpt-6-luna'], ['anthropic', 'claude-haiku-5-5'], ['lmstudio', MODEL]] as const) {
    const row = await goes([`record:${record}`], provider, model);
    expect(row.files[0]!.native).toEqual({ kind: 'audio', goes: false });
    expect(words(row)).toStartWith(`This model cannot listen to recordings or watch videos in Lumen. ${row.other} can take the file itself.`);
    expect(row.other).toMatch(/^Gemini/);
    const { sent, turn } = await ask(provider, model, [record], { provider, model, place: provider === 'lmstudio' ? 'device' : 'cloud', whole: [record] });
    expect(sent).not.toContain(bytes);
    expect(sent).toContain('No text could be read in [1]');
    expect(turn.page!.whole).toBeUndefined();
  }
  // Gemini, but the row did not say so of this file, or spoke of another model.
  for (const said of [undefined, TOLD, { ...TOLD, whole: ['another'] }, { ...TOLD, model: 'gemini-helium', whole: [record] }]) expect((await ask(GOOGLE.provider, GOOGLE.model, [record], said)).sent).not.toContain(bytes);
}, 60_000);

test('one that is too large, too long, or does not say how long it is stays here', async () => {
  const { add, goes, ask } = setup();
  const of = async (...files: string[]) => (await goes(files, GOOGLE.provider, GOOGLE.model)).files.map(({ native }) => native?.goes);
  expect(await of(`video:${15 * MB}:10`, `audio:${5 * MB}:600`, `audio:${10 * MB}:600`, 'audio:900:0')).toEqual([false, true, false, false]);
  // 25 minutes of video together, and the pages of a PDF count in the same room.
  expect(await of('video:900:1500', 'video:900:100')).toEqual([true, false]);
  expect(await of('audio:900:14400', 'pdf:900')).toEqual([false, true]);
  expect(words(await goes(['audio:900:0'], GOOGLE.provider, GOOGLE.model))).toStartWith('A recording or video here is too large or too long to go itself.');
  const [long, pdf] = [await add('long.mp4', mp4File(1_450)), await add('three.pdf', new Uint8Array(pdfFile({ pages: ['A', 'B', 'C', 'D', 'E', 'F'].map((word) => says(word)) })))];
  // The video leaves room for 5 pages, and this PDF has 6.
  expect((await ask(GOOGLE.provider, GOOGLE.model, [pdf.record, long.record], { ...TOLD, whole: [pdf.record, long.record] })).turn.page!.whole).toEqual([long.record]);
}, 60_000);

test('a video that the row left out does not go when there is room for it by then', async () => {
  const { app, add, goes, ask } = setup();
  const [first, second] = [await add('first.mp4', mp4File(1_400)), await add('second.mp4', mp4File(900))];
  const row = await goes([`record:${first.record}`, `record:${second.record}`], GOOGLE.provider, GOOGLE.model);
  expect(row.files.map(({ native }) => native?.goes)).toEqual([true, false]);
  app.store.deleteRecord(first.record);
  const { sent, turn } = await ask(GOOGLE.provider, GOOGLE.model, [first.record, second.record], told(row, first.record, second.record));
  expect(sent).not.toContain('inlineData');
  expect(turn.page!.whole).toBeUndefined();
}, 60_000);

test('what was heard in a recording goes to no model any more once the recording is in the bin', async () => {
  let says = 'They speak of a turquoise awning.';
  const { app, call, cloud, add, ask } = setup(() => says);
  const { record } = await add('meeting.wav', wavFile(2));
  const { id, turn } = await ask(GOOGLE.provider, GOOGLE.model, [record], { ...TOLD, whole: [record] });
  expect(turn.page!.whole).toEqual([record]);
  const next = async (question: string, provider: string, model: string, answer: string) => {
    says = answer;
    await app.secrets.set(provider, `test-key-${provider}-0000000000`);
    app.store.setSetting('default.ask.provider', provider);
    app.store.setSetting('default.ask.model', model);
    cloud.length = 0;
    expect(await (await call<Response>(`/api/chat/${id}/send`, 'POST', { question, provider, model, observed: observedChat(await call<ChatDetail>(`/api/chat/${id}`)) })).text()).toContain('"type":"done"');
    return JSON.stringify(cloud.map(({ body }) => body));
  };
  expect(await next('Are you sure?', GOOGLE.provider, GOOGLE.model, 'Yes, the awning is turquoise.')).toContain('turquoise');
  app.store.deleteRecord(record);
  for (const [provider, model] of [[GOOGLE.provider, GOOGLE.model], ['anthropic', 'claude-haiku-5-5']] as const) expect(await next('And now?', provider, model, 'Fine.')).not.toMatch(/turquoise|awning/);
}, 60_000);
