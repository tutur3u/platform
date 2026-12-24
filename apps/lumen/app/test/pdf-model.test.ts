import { afterEach, expect, test } from 'bun:test';
import { rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pageReader } from '../src/data/picture-words';
import { openApp } from '../src/app';
import { fitting, MOST_TOKENS, nativeOf, PAGE_TOKENS, roomFor } from '../src/chat-files/native';
import type { AddedOriginal, Goes, PicturesTold } from '../src/chat-files/types';
import { type ChatDetail, type ChatScope, observedChat } from '../src/chat/types';
import { withVersionContext } from '../src/data/history-context';
import type { ErasePlan } from '../src/data/erase-types';
import type { PdfFacts } from '../src/data/pdf-facts';
import { RawStore } from '../src/data/raw-store';
import { readApart } from '../src/data/text-extract';
import { fitPlain } from '../src/generate/conversation-room';
import { dispatch } from '../src/server/router';
import { type ChatFile, filesOf, toldRecords } from '../src/ui/chat-files';
import { goesDetails, goesQuery, goesWords, toldBy } from '../src/ui/lib/files-go';
import { en } from '../src/ui/i18n/en';
import { vi } from '../src/ui/i18n/vi';
import { fakeStudio, MODEL, sse } from './fake-lm-studio';
import { knowModels, PRICED, WIRE } from './fixtures/answer-wire';
import { asks, says as answers } from './fixtures/lookup-wire';
import { named } from './fixtures/named-files';
import { memoryKeychain, temporaryHome } from './helpers';
import { pdfFile, says, stream } from './pdf-files';
import { png } from './picture-files';

const cleanup: (() => void)[] = [];
afterEach(() => { while (cleanup.length) cleanup.pop()!(); });
const CLOUDS = [['anthropic', 'claude-haiku-5-5'], ['google', 'gemini-3.8-flash']] as const;
const offer = (words = 'The oven costs 4200 euros') => new Uint8Array(pdfFile({ pages: [says(words)] }));
/** What Send gives back after the row was read: as the browser makes it, for files that are these records by then. */
const told = (goes: Goes, ...records: string[]) => {
  const files = records.map((record, at) => ({ id: `file-${at}`, record })) as ChatFile[];
  return toldRecords(toldBy(goes, files), files);
};
const PDF = Buffer.from('%PDF-').toString('base64').slice(0, 6);
const words = (goes: Goes, language: 'en' | 'vi' = 'en') => goesWords(goes, (key, values) => Object.entries(values ?? {}).reduce((text, [name, value]) => text.replaceAll(`{${name}}`, String(value)), (language === 'en' ? en : vi)[key] as string), language);

function setup(reply: () => string | Response = () => '4200 euros [1].', looksUp: boolean | object = false) {
  const fake = fakeStudio({ loaded: 32_768 });
  const { home, cleanup: remove } = temporaryHome();
  // The list says what the models take, and which of them can look things up. The others get the question once.
  if (looksUp) writeFileSync(join(home, 'model-catalog.json'), JSON.stringify({ updatedAt: Date.now(), models: CLOUDS.map(([provider, model]) => ({ ...PRICED.find((item) => item.provider === provider)!, id: `${provider}/${model}`, model, capabilities: ['tool-use', 'vision', 'file-input'], ...(looksUp === true ? {} : looksUp) })) }));
  else knowModels(home, ['vision', 'file-input']);
  const cloud: { url: string; body: any }[] = [];
  const app = openApp(home, { keychain: memoryKeychain(), platform: 'darwin', logsPath: ':memory:', localFetch: fake.fetcher, fetch: (async (input: unknown, init?: RequestInit) => {
    cloud.push({ url: String(input), body: init?.body ? JSON.parse(String(init.body)) : undefined });
    const wire = Object.values(WIRE).find(({ host }) => String(input).includes(host));
    if (!wire) return Response.json({}, { status: 500 });
    const said = reply();
    if (typeof said !== 'string') return said;
    return String(input).includes('stream') || cloud.at(-1)!.body?.stream ? sse(...[...wire.start, wire.text(said), ...wire.end] as object[]) : Response.json(wire.whole(said));
  }) as never });
  cleanup.push(remove, app.close);
  app.store.setSetting('mind.ai', 'false');
  app.store.setSetting('embeddings.provider', 'off');
  const call = <T>(path: string, method = 'GET', body?: unknown) => dispatch(app.routes, new Request(`http://localhost${path}`, { method, headers: { 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) })) as Promise<T>;
  /** The list of models is on its way from the disk until somebody asks for it. */
  const add = async (name: string, bytes: Uint8Array) => (await call('/api/models/catalog'), await call<AddedOriginal>('/api/chat-files', 'POST', { name, data: Buffer.from(bytes).toString('base64'), locale: 'en' })).original.record;
  const goes = (files: string[], provider: string, model: string) => call<Goes>(`/api/chat-files/goes?${new URLSearchParams([['provider', provider], ['model', model], ...files.map((file) => ['file', file])])}`);
  /** Asks and says what left: the request for the answer as one text. */
  const ask = async (provider: string, model: string, page: object, pictures?: PicturesTold, scope: ChatScope = { kind: 'all' }) => {
    if (provider !== 'lmstudio') await app.secrets.set(provider, `test-key-${provider}-0000000000`);
    app.store.setSetting('default.ask.provider', provider);
    app.store.setSetting('default.ask.model', model);
    cloud.length = 0;
    const { id } = await call<{ id: string }>('/api/chat', 'POST', { scope });
    const said = await (await call<Response>(`/api/chat/${id}/send`, 'POST', { question: 'What does it cost?', provider, model, observed: observedChat(await call<ChatDetail>(`/api/chat/${id}`)), page, pictures: named(app.store, page, pictures) })).text();
    return { id, said, sent: JSON.stringify(provider === 'lmstudio' ? fake.state.chats.at(-1) : cloud.map(({ body }) => body)), turn: (await call<ChatDetail>(`/api/chat/${id}`)).turns.at(-1) };
  };
  const erase = async (id: string) => { const { token } = await call<ErasePlan>(`/api/records/${id}/erase`); await call(`/api/records/${id}/erase`, 'POST', { token, confirm: true }); };
  return { app, home, call, cloud, add, goes, ask, erase };
}

test('each cloud model gets the PDF itself, in its own form, and the answer says so', async () => {
  const { add, goes, ask, call, erase } = setup();
  const record = await add('offer.pdf', offer());
  for (const [provider, model] of CLOUDS) {
    const row = await goes([`record:${record}`], provider, model);
    expect(row.pictures).toEqual({ provider, model, place: 'cloud', takes: provider === 'google' ? ['pdf', 'audio', 'video'] : ['pdf'] });
    expect(row.files).toEqual([{ picture: false, part: 'text', native: { kind: 'pdf', goes: true } }]);
    expect(words(row)).toMatch(/^The PDF itself goes to [^,]+, with its pictures and everything saved in it\. One answer can send and charge a file up to [45] times\. Its record in Library goes too\.$/);
    // Its words go with it, which Details says. A search service that gets them is still named.
    expect(words({ ...row, receivers: row.receivers.map((one) => ({ ...one, uses: [...one.uses, 'search' as const] })) })).toMatch(/up to [45] times\. The text in them goes to [^(]+ \(search\), with anything added to it in Library\. Its record in Library goes too\.$/);
    expect(words(row, 'vi')).toStartWith('Chính tệp PDF được gửi cho ');
    expect(words(row, 'vi')).toContain(`Một câu trả lời có thể gửi và tính phí một tệp tối đa ${provider === 'google' ? 5 : 4} lần.`);
    expect(goesDetails(row, (key, { who } = {}) => en[key].replace('{who}', String(who)))).toMatch(/^Each further request for the same answer sends the file and its record again\. The record holds the text Lumen read in the file and anything you added to it, also if the file was in Library before\. (Anthropic|Google Gemini) keeps requests by its own rules\. Lumen hides nothing inside a file\.$/);
    expect(goesDetails({ ...row, files: [{ picture: false, part: 'text', native: { kind: 'pdf', goes: false } }] }, (key) => en[key])).toBeUndefined();
    const { said, sent, turn, id } = await ask(provider, model, { kind: 'files', ids: [record] }, told(row, record));
    expect(said).toContain('"type":"done"');
    expect(sent.split(PDF).length).toBe(2);
    expect(sent).toContain({ anthropic: '"type":"document"', google: '"mimeType":"application/pdf"' }[provider]);
    expect(sent).toContain('The PDF of [1] is attached itself');
    // Its name is said once, with the record. The file beside it has none of its own.
    expect(sent).not.toContain('offer.pdf"}');
    expect(turn!.page).toMatchObject({ whole: [record] });
    expect(turn!.page!.seen).toBeUndefined();
    // The next question has the words only.
    const next = await (await call<Response>(`/api/chat/${id}/send`, 'POST', { question: 'And then?', provider, model, observed: observedChat(await call<ChatDetail>(`/api/chat/${id}`)) })).text();
    expect(next).toContain('"type":"done"');
  }
  // A scan has no words, so nothing is said about its name alone.
  const scan = await add('scan.pdf', new Uint8Array(pdfFile({ pages: ['0 0 100 100 re f'] })));
  const row = await goes([`record:${scan}`], 'google', 'gemini-3.8-flash');
  expect(row.files).toEqual([{ picture: false, part: 'name', native: { kind: 'pdf', goes: true } }]);
  expect(words(row)).toBe('The PDF itself goes to Google Gemini, with its pictures and everything saved in it. One answer can send and charge a file up to 5 times. Its record in Library goes too.');
  const { id } = await ask('google', 'gemini-3.8-flash', { kind: 'files', ids: [record] }, { provider: 'google', model: 'gemini-3.8-flash', place: 'cloud', whole: [record] });
  await erase(record);
  const { page, activity } = (await call<ChatDetail>(`/api/chat/${id}`)).turns.at(-1)!;
  expect(JSON.stringify([page, activity])).not.toContain(record);
}, 60_000);

test('a file from disk that is in Library already goes with its record and what somebody wrote there, and the line says so', async () => {
  const { app, add, goes, ask } = setup();
  const [provider, model] = CLOUDS[0];
  const record = await add('offer.pdf', offer());
  app.store.updateRecord(record, { ...app.store.getRecord(record).data, text: 'The oven costs 4200 euros. My note: offer them 3900.' });
  // Before it is saved the row knows only its size.
  for (const name of [`pdf:${offer().length}`, `record:${record}`]) expect(words(await goes([name], provider, model))).toEndWith(' Its record in Library goes too.');
  expect(await add('offer.pdf', offer())).toBe(record);
  const { sent } = await ask(provider, model, { kind: 'files', ids: [record] }, told(await goes([`record:${record}`], provider, model), record));
  expect(sent).toContain('My note: offer them 3900.');
}, 60_000);

test('for one answer a file goes no more often than the line says, whatever the model or its maker asks for', async () => {
  const look = (provider: string) => { let round = 0; return () => asks(provider, [{ name: 'search_records', input: { query: `oven ${round += 1}` } }], round); };
  const event = (parts: object[], finishReason: string, more = {}) => ({ candidates: [{ content: { role: 'model', parts }, finishReason, ...more }], usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5, totalTokenCount: 15 } });
  const silent = () => sse(event([], 'STOP'));
  /** Google ends a reply before it is complete, and the SDK asks for the rest by itself. */
  const endless = () => sse(event([{ text: 'And more. ' }], 'CONTINUATION', { continuationToken: 't' }));
  const [anthropic, google] = CLOUDS;
  const cases: [(typeof CLOUDS)[number], () => Response, times: number, says: string][] = [
    // It answers when it is told to, in the last one.
    [anthropic, (() => { const more = look('anthropic'); let n = 0; return () => (n += 1) < 4 ? more() : answers('anthropic', '4200 euros [1].'); })(), 4, '"type":"done"'],
    [anthropic, look('anthropic'), 4, 'generation_empty'],
    // Google is asked once more when nothing was shown.
    [google, look('google'), 5, 'generation_empty'],
    [google, silent, 2, 'generation_empty'],
    [google, endless, 5, 'file_sent_most'],
  ];
  // With the web on, an answer may take more rounds, but not with such a file.
  const withWeb: typeof cases = [[anthropic, look('anthropic'), 4, 'generation_empty'], [google, look('google'), 5, 'generation_empty']];
  for (const [at, [[provider, model], reply, times, end]] of [...cases, ...withWeb].entries()) {
    const { app, add, goes, ask, call, cloud } = setup(reply, true);
    await call('/api/models/catalog');
    if (at >= cases.length) await call('/api/settings', 'PUT', { values: { 'web.enabled': true } });
    const record = await add('offer.pdf', offer());
    const row = await goes([`record:${record}`], provider, model);
    expect(words(row)).toContain(`up to ${provider === 'google' ? 5 : 4} times.`);
    const { said } = await ask(provider, model, { kind: 'files', ids: [record] }, told(row, record));
    expect(said).toContain(end);
    expect(cloud.filter(({ body }) => JSON.stringify(body).includes(PDF))).toHaveLength(times);
    expect(cloud).toHaveLength(times);
    // Every one of them was paid for, so Usage has them all.
    if (reply === endless) expect(app.store.db.query("SELECT input_tokens AS input, output_tokens AS output FROM ai_usage WHERE operation = 'ask'").all()).toEqual([{ input: 50, output: 25 }]);
  }
}, 60_000);

test('an answer of several requests costs what each of them costs, not what one of that size would', async () => {
  const [, [provider, model]] = CLOUDS;
  const steps = (low: string, high: string) => [{ min: 0, max: 200_000, cost: low }, { min: 200_000, cost: high }];
  for (const [last, times] of [[0, 5], [3, 3]] as const) {
    let n = 0;
    const { app, add, goes, ask, call, cloud } = setup(() => {
      const ends = (n += 1) === last;
      return sse({ candidates: [{ content: { role: 'model', parts: [{ text: 'And more. ' }] }, finishReason: ends ? 'STOP' : 'CONTINUATION', ...(ends ? {} : { continuationToken: 't' }) }], usageMetadata: { promptTokenCount: 150_000, candidatesTokenCount: 1_000, totalTokenCount: 151_000 } });
    }, { input: '0.000001', output: '0.00001', inputTiers: steps('0.000001', '0.000002'), outputTiers: steps('0.00001', '0.00002') });
    await call('/api/models/catalog');
    const record = await add('offer.pdf', offer());
    await ask(provider, model, { kind: 'files', ids: [record] }, told(await goes([`record:${record}`], provider, model), record));
    expect(cloud).toHaveLength(times);
    const rows = app.store.db.query("SELECT input_tokens AS input, output_tokens AS output, cost_nanos / 1e9 AS cost FROM ai_usage WHERE operation = 'ask'").all() as { input: number; output: number; cost: number }[];
    expect(rows).toMatchObject([{ input: times * 150_000, output: times * 1_000 }]);
    expect(rows[0]!.cost).toBeCloseTo(times * 0.16, 9);
  }
}, 60_000);

test('that number holds for such a file only: words and pictures are asked for the rest as often as Google says', async () => {
  const [, [provider, model]] = CLOUDS;
  for (const kind of ['words', 'picture'] as const) {
    let n = 0;
    const { add, goes, ask, cloud } = setup(() => {
      const more = (n += 1) < 8;
      return sse({ candidates: [{ content: { role: 'model', parts: [{ text: `Part ${n}. ` }] }, ...(more ? { finishReason: 'CONTINUATION', continuationToken: 't' } : { finishReason: 'STOP' }) }], usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5, totalTokenCount: 15 } });
    });
    const record = kind === 'words' ? await add('offer.pdf', offer()) : await add('oven.png', png(80, 60));
    const row = kind === 'words' ? undefined : told(await goes([`record:${record}`], provider, model), record);
    const { said, turn } = await ask(provider, model, { kind: 'files', ids: [record] }, row);
    expect(said).toContain('"type":"done"');
    expect(turn!.answer.trim()).toEndWith('Part 8.');
    expect(cloud).toHaveLength(8);
    expect(cloud.filter(({ body }) => JSON.stringify(body).includes('"inlineData"'))).toHaveLength(kind === 'words' ? 0 : 8);
  }
}, 60_000);

test('only words go without the word of the row, or to somebody else', async () => {
  const { add, ask } = setup();
  const record = await add('offer.pdf', offer());
  const [provider, model] = CLOUDS[0];
  const row: PicturesTold = { provider, model, place: 'cloud', whole: [record] };
  const page = { kind: 'files', ids: [record] };
  for (const other of [undefined, { provider, model, place: 'cloud' as const }, { ...row, whole: [] }, { ...row, provider: 'google' }, { ...row, model: 'claude-opus-5' }, { ...row, place: 'network' as const }]) {
    const { said, sent, turn } = await ask(provider, model, page, other);
    expect(said).toContain('"type":"done"');
    expect(sent).toContain('4200 euros');
    expect(sent).not.toContain(PDF);
    expect(sent).not.toContain('attached itself');
    expect(turn!.page!.whole).toBeUndefined();
  }
  for (const wrong of [{ ...row, takes: ['pdf'] }, { ...row, whole: Array.from({ length: 1_000 }, () => record) }]) await expect(ask(provider, model, page, wrong as never)).rejects.toMatchObject({ code: 'invalid_request' });
}, 60_000);

test('an older original that is attached goes itself, and never the newer one of its record', async () => {
  const { app, home, call, add, goes, ask, cloud, erase } = setup();
  const [provider, model] = CLOUDS[0];
  const [march, april] = [offer('March costs 4200 euros'), offer('April costs 9900 euros')];
  const inside = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64');
  const originalOf = async (record: string) => (await call<{ original: AddedOriginal['original'] | null }>(`/api/chat-files/record/${record}`)).original?.id;
  /** The record stands for another file from now on. */
  const becomes = (record: string, rawId: string) => withVersionContext(app.store.db, { actor: 'import', kind: 'process', rawId }, () => app.store.db.query('UPDATE records SET data = data WHERE id = ?').run(record));
  const [first, other] = [await add('march.pdf', march), await add('april.pdf', april)];
  const [old, newer] = [(await originalOf(first))!, (await originalOf(other))!];
  const row = await goes([`record:${first}`], provider, model);
  expect(row.originals).toEqual({ [first]: old });
  const read = told(row, first);
  expect(read?.originals).toEqual({ [first]: old });
  expect((await ask(provider, model, { kind: 'files', ids: [first] }, read)).sent).toContain(inside(march));

  // What was attached is not there any more in that form, so nothing goes, not its words either.
  becomes(first, newer);
  await expect(ask(provider, model, { kind: 'files', ids: [first] }, read)).rejects.toMatchObject({ code: 'file_replaced', status: 409 });
  expect(cloud).toHaveLength(0);
  // Attached again it is a record of its own, and goes as it was attached.
  const again = await add('march.pdf', march);
  expect(again).not.toBe(first);
  expect(await add('march.pdf', march)).toBe(again);
  const { sent, turn } = await ask(provider, model, { kind: 'files', ids: [again] }, told(await goes([`record:${again}`], provider, model), again));
  expect(sent).toContain(inside(march));
  expect(sent).not.toContain(inside(april));
  expect(turn!.page!.whole).toEqual([again]);

  // One whose bytes are gone from the disk is not left out in silence.
  const saved = told(await goes([`record:${again}`], provider, model), again);
  const { hash } = app.store.db.query('SELECT hash FROM raw_inputs WHERE id = ?').get(old) as { hash: string };
  rmSync(new RawStore(home, app.store).path(hash));
  await expect(ask(provider, model, { kind: 'files', ids: [again] }, saved)).rejects.toMatchObject({ code: 'file_replaced' });
  expect(cloud).toHaveLength(0);

  // In the bin, or gone for good: left out as before.
  await erase(again);
  expect((await ask(provider, model, { kind: 'files', ids: [again] }, saved)).sent).not.toContain(PDF);
}, 60_000);

test('a page that does not say which file it means gets none, instead of the newest', async () => {
  const { add, ask, cloud } = setup();
  const [provider, model] = CLOUDS[0];
  const [pdf, picture] = [await add('offer.pdf', offer()), await add('oven.png', png(80, 60))];
  const page = { kind: 'files', ids: [pdf, picture] };
  for (const originals of [undefined, {}, { [picture]: 'another' }, { another: 'x' }]) {
    await expect(ask(provider, model, page, { provider, model, place: 'cloud', whole: [pdf], originals })).rejects.toMatchObject({ code: 'file_unnamed', status: 409 });
    expect(cloud).toHaveLength(0);
  }
  // A picture goes without being named in `whole`, so it has to be named as well.
  await expect(ask(provider, model, { kind: 'files', ids: [picture] }, { provider, model, place: 'cloud', originals: undefined })).rejects.toMatchObject({ code: 'file_unnamed' });
  // Only its words go, which are those of the record.
  expect((await ask(provider, model, { kind: 'files', ids: [pdf] }, { provider, model, place: 'cloud', whole: [], originals: undefined })).said).toContain('"type":"done"');
}, 60_000);

test('neither message about a file says that nothing was sent, as the question can have left by then', () => {
  for (const key of ['error.file_replaced', 'error.file_unnamed'] as const) {
    expect(en[key]).toContain('not sent with your question');
    expect(en[key]).not.toMatch(/nothing/i);
    expect(vi[key]).toContain('không được gửi cùng câu hỏi');
  }
});

test('a question from before says which of its files has changed since', async () => {
  const { app, call, add } = setup();
  const originalOf = async (record: string) => (await call<{ original: AddedOriginal['original'] | null }>(`/api/chat-files/record/${record}`)).original!.id;
  const becomes = (record: string, rawId?: string) => withVersionContext(app.store.db, { actor: 'import', kind: 'process', rawId }, () => app.store.db.query('UPDATE records SET data = data WHERE id = ?').run(record));
  const [first, other] = [await add('march.pdf', offer('March')), await add('april.pdf', offer('April'))];
  const [march, april] = [await originalOf(first), await originalOf(other)];
  await Bun.sleep(5);
  const asked = Date.now();
  const files = filesOf({ page: { kind: 'files', total: 2, deleted: 0, records: [first, other].map((id) => ({ id, title: id, collectionId: 'mind-library' })) } as never, createdAt: asked });
  expect(files.map((file) => file.asked)).toEqual([asked, asked]);
  const changed = async (files: ChatFile[]) => (await call<Goes>(`/api/chat-files/goes?${goesQuery([...files, { id: 'new', name: 'new.txt', kind: 'text' }], ...CLOUDS[0]).queryKey[2]}`)).files.map((file) => file.changed);
  expect(await changed(files)).toEqual([undefined, undefined, undefined]);
  await Bun.sleep(5);
  // Somebody wrote in the record. The file is the same.
  becomes(first);
  expect(await changed(files)).toEqual([undefined, undefined, undefined]);
  becomes(first, april);
  expect(await changed(files)).toEqual([true, undefined, undefined]);
  // It was put back.
  becomes(first, march);
  expect(await changed(files)).toEqual([undefined, undefined, undefined]);
  // Asked again, when each had stood for both files: one ends with the higher id, the other with the lower one.
  for (const original of [march, april]) becomes(other, original);
  await Bun.sleep(5);
  const later = files.map((file) => ({ ...file, asked: Date.now() }));
  await Bun.sleep(5);
  expect(await changed(later)).toEqual([undefined, undefined, undefined]);
  becomes(first, april);
  becomes(other, march);
  expect(await changed(later)).toEqual([true, true, undefined]);
  await expect(call(`/api/chat-files/goes?file=document&asked=x`)).rejects.toMatchObject({ code: 'invalid_request' });
}, 60_000);

test('a file that is replaced while the answer is written is named later, also in a copy of the chat', async () => {
  let during = () => {};
  const { app, call, add, goes, ask } = setup(() => { during(); return '4200 euros [1].'; });
  const originalOf = async (record: string) => (await call<{ original: AddedOriginal['original'] }>(`/api/chat-files/record/${record}`)).original.id;
  const [first, other] = [await add('march.pdf', offer('March')), await add('april.pdf', offer('April'))];
  const newer = await originalOf(other);
  const row = await goes([`record:${first}`], ...CLOUDS[0]);
  await Bun.sleep(5);
  during = () => {
    const until = Date.now() + 5;
    while (Date.now() < until);
    withVersionContext(app.store.db, { actor: 'import', kind: 'process', rawId: newer }, () => app.store.db.query('UPDATE records SET data = data WHERE id = ?').run(first));
  };
  const { id, turn } = await ask(...CLOUDS[0], { kind: 'files', ids: [first] }, told(row, first));
  const copy = await call<{ id: string }>(`/api/chat/${id}/copy`, 'POST', { id: turn!.id, createdAt: turn!.createdAt });
  for (const stored of [turn!, (await call<ChatDetail>(`/api/chat/${copy.id}`)).turns.at(-1)!]) {
    const files = filesOf(stored);
    expect(files[0]!.asked).toBeLessThan(stored.createdAt);
    expect((await call<Goes>(`/api/chat-files/goes?${goesQuery(files, ...CLOUDS[0]).queryKey[2]}`)).files[0]!.changed).toBe(true);
  }
}, 60_000);

test('the words of a file that was replaced do not go either, to a model that takes neither files nor pictures', async () => {
  const { app, call, add, goes, ask, cloud } = setup(undefined, { capabilities: ['tool-use'] });
  await call('/api/models/catalog');
  const [provider, model] = CLOUDS[0];
  const [first, other] = [await add('march.pdf', offer('March costs 4200 euros')), await add('april.pdf', offer('April costs 9900 euros'))];
  const row = await goes([`record:${first}`], provider, model);
  expect(row.pictures).toBeUndefined();
  const read = told(row, first);
  expect(Object.keys(read!)).toEqual(['originals']);
  const page = { kind: 'files', ids: [first] };
  const { sent } = await ask(provider, model, page, read);
  expect(sent).toContain('March costs 4200 euros');
  expect(sent).not.toContain(PDF);
  const { original } = await call<{ original: AddedOriginal['original'] }>(`/api/chat-files/record/${other}`);
  withVersionContext(app.store.db, { actor: 'import', kind: 'process', rawId: original.id }, () => app.store.db.query('UPDATE records SET data = (SELECT data FROM records WHERE id = ?) WHERE id = ?').run(other, first));
  await expect(ask(provider, model, page, read)).rejects.toMatchObject({ code: 'file_replaced', status: 409 });
  expect(cloud).toHaveLength(0);
  // A page from before an update says nothing of it, and asks as before.
  expect((await ask(provider, model, page)).said).toContain('"type":"done"');
  // One saved right here is known by its own answer, also when the row had not said anything yet.
  expect(toldRecords(undefined, [{ id: 'a', name: 'march.pdf', record: first, original: 'march' }])).toEqual({ originals: { [first]: 'march' } });
  expect(toldRecords(undefined, [{ id: 'a', name: 'march.pdf', record: first }])).toBeUndefined();
}, 60_000);

test('what was saved for the question counts, not what its record became since', () => {
  const files = [{ id: 'a', name: 'march.pdf', record: 'r1', original: 'march' }, { id: 'b', name: 'plan.pdf', record: 'r2' }, { id: 'c', name: 'notes.txt', record: 'r3' }];
  expect(toldRecords({ provider: 'google', model: 'any', place: 'cloud', whole: ['a', 'b'], originals: { r1: 'april', r2: 'plan' } }, files))
    .toEqual({ provider: 'google', model: 'any', place: 'cloud', whole: ['r1', 'r2'], originals: { r1: 'march', r2: 'plan' } });
});

test('a PDF that is only open, outside the chat, in the bin or gone for good never goes', async () => {
  const { app, add, ask, erase } = setup();
  const record = await add('offer.pdf', offer());
  const [provider, model] = CLOUDS[1];
  const row: PicturesTold = { provider, model, place: 'cloud', whole: [record] };
  const page = { kind: 'files', ids: [record] };
  expect((await ask(provider, model, { kind: 'record', id: record }, row)).sent).not.toContain(PDF);
  const other = app.store.createCollection({ name: 'Recipes', fields: [{ key: 'name', label: 'Name', type: 'text' }] } as never) as { id: string };
  app.store.createRecords(other.id, [{ name: 'Bread' }]);
  expect((await ask(provider, model, page, row, { kind: 'collections', ids: [other.id] })).sent).not.toContain(PDF);
  const [binned, gone] = [await add('b.pdf', offer('Second')), await add('c.pdf', offer('Third'))];
  app.store.deleteRecord(binned);
  await erase(gone);
  expect((await ask(provider, model, { kind: 'files', ids: [binned, gone] }, { ...row, whole: [binned, gone] })).sent).not.toContain(PDF);
}, 60_000);

/** Only on a Mac are scanned pages read too. */
const ONLY_TEXT = pageReader() ? 'The text of a PDF includes the words Lumen reads on scanned pages, but not its pictures.' : 'Only the text of a PDF is read here, not its pictures.';

test('a model that takes no PDF gets the text, and the row names one that can', async () => {
  const { app, add, goes, ask } = setup();
  const record = await add('offer.pdf', offer());
  const before = await goes([`record:${record}`, 'pdf:2000'], 'lmstudio', MODEL);
  expect(before).toMatchObject({ files: [{ native: { goes: false } }, { native: { goes: false } }] });
  expect(before.other).toBeUndefined();
  await app.secrets.set('google', 'test-key-google-0000000000');
  const row = await goes([`record:${record}`], 'lmstudio', MODEL);
  expect(row.other).toMatch(/^Gemini/);
  expect(words(row)).toStartWith(`${ONLY_TEXT} ${row.other} can read the PDF itself. With this question, nothing goes to the internet.`);
  const { sent } = await ask('lmstudio', MODEL, { kind: 'files', ids: [record] }, { provider: 'lmstudio', model: MODEL, place: 'device', whole: [record] });
  expect(sent).toContain('4200 euros');
  expect(sent).not.toContain(PDF);
  // OpenAI has the words of a PDF, and the row does not promise more.
  const gpt = await goes([`record:${record}`], 'openai', 'gpt-6-luna');
  expect(words(gpt)).toStartWith(`${ONLY_TEXT} ${row.other} can read the PDF itself. The text in them goes to OpenAI`);
  expect((await ask('openai', 'gpt-6-luna', { kind: 'files', ids: [record] }, { provider: 'openai', model: 'gpt-6-luna', place: 'cloud', whole: [record] })).sent).not.toContain(PDF);
  // A question without a PDF says nothing about it.
  expect(words(await goes(['document'], 'lmstudio', MODEL))).not.toContain('PDF');
}, 60_000);

test('who takes a PDF comes from the makers and the list together', () => {
  const of = (provider: string, model: string, ...capabilities: string[]) => nativeOf(provider, { provider, model, capabilities } as never);
  const both = ['vision', 'file-input'];
  for (const [provider, model] of [...CLOUDS, ['google', 'gemini-helium']] as const) expect(of(provider, model, ...both)).toEqual(provider === 'google' ? ['pdf', 'audio', 'video'] : ['pdf']);
  for (const [provider, model, ...marks] of [['openai', 'gpt-6-luna', ...both], ['openai', 'gpt-6.3-astra', ...both], ['anthropic', 'claude-haiku-5-5', 'vision'], ['anthropic', 'claude-haiku-5-5', 'file-input'], ['google', 'gemma-4-31b-it', ...both], ['google', 'gemini-3-pro-image', ...both],
    ['google', 'gemini-omni-flash-preview', ...both], ['tuturuuu-ai', 'google/gemini-3.8-flash', ...both], ['lmstudio', 'any', ...both]] as [string, string, ...string[]][]) expect(of(provider, model, ...marks)).toEqual([]);
  expect(nativeOf('openai', undefined)).toEqual([]);
});

test('files over the limit of the maker, with too many pages, locked or broken stay here', async () => {
  const MB = 1024 * 1024;
  const pdfs = (...sizes: number[]) => sizes.map((bytes) => ({ kind: 'pdf' as const, bytes }));
  expect(fitting('google', pdfs(10 * MB, 5 * MB, 4 * MB), 1_000_000)).toEqual([true, false, true]);
  expect(fitting('nobody', pdfs(1), 1_000_000)).toEqual([false]);
  expect([roomFor(1_000_000), roomFor(200_000), roomFor(0)]).toEqual([MOST_TOKENS, 100_000, 0]);
  const facts = (bytes: Uint8Array) => readApart<PdfFacts>(Buffer.from(bytes), 'pdf-facts');
  expect(await facts(pdfFile({ pages: [says('A'), says('B'), says('C')] }))).toEqual({ pages: 3, tokens: 3 * PAGE_TOKENS, locked: false });
  await expect(facts(Buffer.from('%PDF-1.7 broken'))).rejects.toMatchObject({ code: 'data_file_invalid' });
  const { add, ask, goes } = setup();
  const [long, short] = [await add('long.pdf', pdfFile({ pages: Array.from({ length: 101 }, (_, n) => says(`Page ${n + 1}`)) })), await add('short.pdf', offer())];
  const [provider, model] = CLOUDS[1];
  const { said, sent, turn } = await ask(provider, model, { kind: 'files', ids: [long, short] }, told(await goes([`record:${long}`, `record:${short}`], provider, model), long, short));
  expect(said).toContain('"type":"done"');
  expect(sent.split(PDF).length).toBe(2);
  expect(turn!.page!.whole).toEqual([short]);
  const row = await goes([`pdf:${10 * MB}`, `pdf:${8 * MB}`], provider, model);
  expect(row.files.map(({ native }) => native?.goes)).toEqual([true, false]);
  expect(words(row)).toContain('The others are too large together, so only their text goes.');
  // Its pages count in a window that has an end, like pictures.
  const room = () => new Map([['a', { tokens: 3 * PAGE_TOKENS }], ['b', {}]]);
  const kept = room();
  fitPlain({ said: [], texts: [] } as never, { tokens: 16_000, chars: 24_000, reply: 1_000 }, [], kept);
  expect([...kept.keys()]).not.toContain('a');
}, 60_000);

test('a PDF and a picture go together, each named for what it is', async () => {
  const { add, ask, goes } = setup();
  const [pdf, picture] = [await add('offer.pdf', offer()), await add('oven.png', png(80, 60))];
  const [provider, model] = CLOUDS[0];
  const { sent, turn } = await ask(provider, model, { kind: 'files', ids: [pdf, picture] }, told(await goes([`record:${pdf}`, `record:${picture}`], provider, model), pdf, picture));
  expect(turn!.page).toMatchObject({ seen: [picture], whole: [pdf] });
  expect(sent).toContain('The picture of [2] is attached');
  expect(sent).toContain('The PDF of [1] is attached itself');
  expect(sent.indexOf('"type":"image"')).toBeGreaterThan(0);
  expect(sent.indexOf('"type":"image"')).toBeLessThan(sent.indexOf('"type":"document"'));
}, 60_000);

test('only the files that the row named go themselves, also when there is room for more by then', async () => {
  const { app, add, ask, goes } = setup();
  const [provider, model] = CLOUDS[1];
  const large = (words: string, size: number) => new Uint8Array(pdfFile({ pages: [says(words)], objects: { 20: stream('', Buffer.alloc(size, words)) } }));
  const MB = 1024 * 1024;
  const [a, b] = [await add('a.pdf', large('Alpha', 8 * MB)), await add('b.pdf', large('Bravo', 8 * MB))];
  const row = await goes([`record:${a}`, `record:${b}`], provider, model);
  expect(row.files.map(({ native }) => native?.goes)).toEqual([true, false]);
  expect(told(row, a, b)!.whole).toEqual([a]);
  app.store.deleteRecord(a);
  const after = await ask(provider, model, { kind: 'files', ids: [a, b] }, told(row, a, b));
  expect(after.said).toContain('"type":"done"');
  expect(after.sent).not.toContain(PDF);
  expect(after.turn!.page!.whole).toBeUndefined();
  // The same file twice is one record, which leaves room for the last one.
  const [c, d] = [await add('c.pdf', large('Charlie', 5 * MB)), await add('d.pdf', large('Delta', 5 * MB))];
  const twice = await goes([`pdf:${5 * MB}`, `pdf:${5 * MB}`, `pdf:${5 * MB}`], provider, model);
  expect(twice.files.map(({ native }) => native?.goes)).toEqual([true, true, false]);
  const same = await ask(provider, model, { kind: 'files', ids: [c, c, d] }, told(twice, c, c, d));
  expect(same.sent.split(PDF).length).toBe(2);
  expect(same.turn!.page!.whole).toEqual([c]);
}, 60_000);

test('pages and words are counted as they are, whatever the file says about itself', async () => {
  const facts = (bytes: Uint8Array) => readApart<PdfFacts>(Buffer.from(bytes), 'pdf-facts');
  const many = pdfFile({ pages: Array.from({ length: 300 }, (_, n) => says(`Page ${n + 1}`)) });
  const lie = Buffer.from(many.toString('latin1').replace('/Count 300', '/Count 1  '), 'latin1');
  expect(lie.equals(many)).toBe(false);
  expect(await facts(lie)).toEqual({ pages: 300, tokens: 300 * PAGE_TOKENS, locked: false });
  const dense = pdfFile({ pages: [Array.from({ length: 40_000 }, (_, n) => says(`word${n} lorem ipsum dolor sit amet consectetur`, 72, 700 - n % 600, 1)).join('\n')] });
  const { pages, tokens } = await facts(dense);
  expect(pages).toBe(1);
  expect(tokens).toBeGreaterThan(MOST_TOKENS);
  const { add, ask } = setup();
  const [provider, model] = CLOUDS[0];
  for (const [name, bytes] of [['lie.pdf', lie], ['dense.pdf', dense]] as const) {
    const record = await add(name, bytes);
    const { said, sent, turn } = await ask(provider, model, { kind: 'files', ids: [record] }, { provider, model, place: 'cloud', whole: [record] });
    expect(said).toContain('"type":"done"');
    expect(sent).not.toContain(PDF);
    expect(turn!.page!.whole).toBeUndefined();
  }
}, 120_000);

test('a file that the maker refuses goes once, and its words are asked about instead', async () => {
  for (const [provider, model] of CLOUDS) {
    for (const status of [400, 413]) {
      let tries = 0;
      const { add, ask, cloud } = setup(() => (tries += 1) === 1 ? Response.json({ error: { message: 'cannot read this file' } }, { status }) : 'It costs 4200 euros [1].');
      const record = await add('offer.pdf', offer());
      const { said, turn } = await ask(provider, model, { kind: 'files', ids: [record] }, { provider, model, place: 'cloud', whole: [record] });
      expect(said).toContain('"type":"done"');
      const sent = cloud.map(({ body }) => JSON.stringify(body));
      expect(sent.map((body) => body.includes(PDF))).toEqual([true, false]);
      expect(sent[1]).toContain('4200 euros');
      expect(sent[1]).not.toContain('attached itself');
      expect(turn!.answer).toContain('4200 euros');
      expect(turn!.page!.whole).toBeUndefined();
    }
  }
  // Any other failure is told as before, and nothing goes twice.
  const { add, ask, cloud } = setup(() => Response.json({}, { status: 500 }));
  const record = await add('offer.pdf', offer());
  const [provider, model] = CLOUDS[0];
  expect((await ask(provider, model, { kind: 'files', ids: [record] }, { provider, model, place: 'cloud', whole: [record] })).said).toContain('"type":"error"');
  expect(cloud).toHaveLength(1);
}, 60_000);

test('what a model read in a PDF without words goes to no model any more once the PDF is deleted', async () => {
  for (const how of ['bin', 'erase'] as const) {
    let says = 'A shop with a turquoise awning.';
    const { app, call, add, ask, cloud, erase } = setup(() => says);
    const record = await add('scan.pdf', new Uint8Array(pdfFile({ pages: ['0 0 100 100 re f'] })));
    const [provider, model] = CLOUDS[0];
    const { id, turn } = await ask(provider, model, { kind: 'files', ids: [record] }, { provider, model, place: 'cloud', whole: [record] });
    expect(turn!.page!.whole).toEqual([record]);
    const next = async (question: string, [to, name]: readonly [string, string], answer: string) => {
      says = answer;
      await app.secrets.set(to, `test-key-${to}-0000000000`);
      app.store.setSetting('default.ask.provider', to);
      app.store.setSetting('default.ask.model', name);
      cloud.length = 0;
      const said = await (await call<Response>(`/api/chat/${id}/send`, 'POST', { question, provider: to, model: name, observed: observedChat(await call<ChatDetail>(`/api/chat/${id}`)) })).text();
      expect(said).toContain('"type":"done"');
      return JSON.stringify(cloud.map(({ body }) => body));
    };
    expect(await next('Are you sure?', CLOUDS[0], 'Yes, the awning is turquoise.')).toContain('turquoise');
    if (how === 'bin') app.store.deleteRecord(record); else await erase(record);
    for (const maker of CLOUDS) {
      const sent = await next('And now?', maker, 'Fine.');
      expect(sent).toContain('And now?');
      expect(sent).not.toMatch(/turquoise|awning/);
    }
  }
}, 60_000);
