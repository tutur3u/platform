import { afterEach, beforeEach, expect, test } from 'bun:test';
import { appendFileSync, mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { openApp } from '../src/app';
import { copyChat } from '../src/chat/copy';
import { titleFrom } from '../src/chat/title';
import { buildRequest } from '../src/profile/prompt';
import type { ChatThread } from '../src/chat/types';
import { evidenceFor } from '../src/profile/evidence';
import { isMarked, markOffered, recordsBehind, wasOffered } from '../src/questions/behind';
import { findingKey, sameSubject, type Subject, subjectOf } from '../src/questions/find';
import type { DataQuestion, Finding } from '../src/questions/types';
import { isQuestion, readQuestions } from '../src/questions/write';
import { dispatch } from '../src/server/router';
import { answerTo, byTitle, club, isAsking, iso, pass } from './data-questions-world';
import { chunk, fakeStudio, MODEL, sse } from './fake-lm-studio';
import { memoryKeychain, temporaryHome } from './helpers';

let homes: ReturnType<typeof temporaryHome>[];
let app: ReturnType<typeof openApp>;
let studio: ReturnType<typeof fakeStudio>;
/** What the model writes, and which findings it writes it about. */
let about: string;
let words: string;
const WORDED = 'Which of these lines about Mara Quill needs a second look?';
beforeEach(() => {
  [about, words] = ['Mara Quill', WORDED];
  homes = [temporaryHome(), temporaryHome()];
  studio = fakeStudio({ loaded: 32_768, answer: (body) => sse(chunk({ role: 'assistant', content: JSON.stringify(answerTo(body, (prompt) => ({
    questions: prompt.split('\n').flatMap((line) => line.startsWith('{"n"') && line.includes(about) ? [{ role: 'surprise', n: [(JSON.parse(line) as { n: number }).n], text: words }] : []) }))) }), chunk({}, 'stop'), 'data: [DONE]\n\n') });
  open();
});
const open = () => {
  app = openApp(homes[0]!.home, { keychain: memoryKeychain(), logsPath: ':memory:', localFetch: studio.fetcher });
  app.store.setSetting('default.ask.provider', 'lmstudio'); app.store.setSetting('default.ask.model', MODEL);
};
afterEach(() => { app.close(); for (const { cleanup } of homes) cleanup(); });
const call = <T,>(method: string, path: string, body?: unknown) => dispatch(app.routes, new Request(`http://localhost${path}`, {
  method, ...(body !== undefined && { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }) })) as Promise<T>;
const connect = async () => {
  const root = join(realpathSync(homes[1]!.home), 'Club');
  for (const [path, text] of Object.entries(club())) { const at = join(root, path); mkdirSync(dirname(at), { recursive: true }); writeFileSync(at, text); }
  await call('POST', '/api/mind/sources', { paths: [root] });
};
const passes = async (n = 4) => { for (let at = 0; at < n; at += 1) await pass(app); };
const shown = () => call<DataQuestion[]>('GET', '/api/mind/questions?locale=en');
const texts = async () => (await shown()).map(({ text }) => text);
const set = (values: object) => call('PUT', '/api/mind/settings', values);
const asks = () => studio.state.chats.filter(isAsking).length;

test('a question that is taken away stays away, and Undo brings it back', async () => {
  await connect();
  await passes(1);
  const before = await shown();
  const one = before.find(({ text }) => text.includes('North ferry'))!;
  await call('POST', '/api/mind/questions', { remove: one.id });
  expect(await texts()).toEqual(before.filter(({ id }) => id !== one.id).map(({ text }) => text));
  await call('POST', '/api/mind/questions', { restore: one.id });
  expect(await shown()).toEqual(before);
  await call('POST', '/api/mind/questions', { remove: one.id });
  // Something new to look at, a restart, and a model that writes about the same finding in other words.
  app.store.createRecords('default-notes', [{ title: 'Tea' }], 'user');
  await passes(1);
  app.close();
  open();
  about = '"kind":"rhythm"';
  await set({ ai: true, aiDaily: 100 });
  await set({ aiQuestions: true });
  await passes();
  expect(asks()).toBe(1);
  expect(String(studio.state.chats.find(isAsking)!.messages.at(-1).content)).toContain(about);
  const left = await shown();
  expect(left.length).toBeGreaterThan(1);
  for (const { text } of left) expect(text).not.toMatch(/North ferry|second look/);
});

test('taking one away again and again pushes no other out of what is known as offered', async () => {
  await connect();
  await passes(1);
  const [first, second] = await shown();
  await call('POST', '/api/mind/questions', { remove: second!.id });
  for (let at = 0; at < 25; at += 1) { await call('POST', '/api/mind/questions', { remove: first!.id }); await call('POST', '/api/mind/questions', { restore: first!.id }); }
  expect((JSON.parse(app.store.getSetting('mind.questions')!) as { before: object[] }).before).toHaveLength(2);
  expect(wasOffered(app.store, second!.text)).toBe(true);
});

test('a question that is taken away stays away when only the numbers behind it change', async () => {
  await connect();
  about = '"kind":"rhythm"';
  await set({ ai: true, aiDaily: 100 });
  await set({ aiQuestions: true });
  await passes();
  await call('POST', '/api/mind/questions', { remove: (await shown()).find(({ text }) => text === WORDED)!.id });
  words = 'Why does Mara Quill miss the other rowers on Tuesdays?';
  const add = (rows: string[][]) => appendFileSync(join(realpathSync(homes[1]!.home), 'Club/register/Weeks 5 to 8.csv'), `\n${rows.map((row) => row.join(',')).join('\n')}`);
  const LATE = ['Mara Quill', 'Ivo Brandt', 'Lena Osei', 'Tam Ruiz'];
  add(LATE.map((name) => [iso(56 + 1), name, 'late']));
  await passes();
  // It was asked about anew, and the pattern is still among what was sent.
  expect(asks()).toBe(2);
  expect(String(studio.state.chats.filter(isAsking).at(-1)!.messages.at(-1).content)).toContain(about);
  expect((await shown()).length).toBeGreaterThan(1);
  // Another thing about the same person is another question.
  expect((await texts()).filter((text) => /other rowers|Tuesday/.test(text))).toEqual([]);
  // The same words about something else are offered: only that one thing was taken away.
  about = 'PX-310';
  words = 'What does PX-310 have to do with the other files?';
  add([[iso(56 + 2), 'Mara Quill', 'here']]);
  await passes();
  expect(await texts()).toContain(words);
});

test('erasing a record for good brings nothing back that was taken away, and keeps none of its words', async () => {
  await connect();
  await passes(1);
  const list = await shown();
  const rhythm = list.find(({ text }) => text.includes('Tuesday'))!;
  await call('POST', '/api/mind/questions', { remove: rhythm.id });
  const erase = async (title: string) => {
    const id = byTitle(app).get(title)!;
    const { token } = await call<{ token: string }>('GET', `/api/records/${id}/erase`);
    await call('POST', `/api/records/${id}/erase`, { token, confirm: true });
    return id;
  };
  const erased = await erase('Travel list');
  const kept = app.store.getSetting('mind.questions')!;
  expect(kept).toContain('rhythm');
  expect(kept).not.toMatch(/quill|brandt|ferry|weeks|tuesday/i);
  expect(kept).not.toContain(erased);
  await call('POST', '/api/mind/questions', { restore: rhythm.id });
  await passes(1);
  expect((await texts()).length).toBeGreaterThan(1);
  expect((await texts()).filter((text) => /Tuesday/.test(text))).toEqual([]);
  // A model writes about the same names and days, which the records that are left still show.
  about = '"kind":"rhythm"';
  await set({ ai: true, aiDaily: 100 });
  await set({ aiQuestions: true });
  await passes();
  expect(String(studio.state.chats.filter(isAsking).at(-1)!.messages.at(-1).content)).toContain(about);
  expect(await texts()).not.toContain(WORDED);
  // Without any of its records nothing about it is left.
  await erase('Weeks 1 to 4');
  await erase('Weeks 5 to 8');
  expect(app.store.getSetting('mind.questions') ?? '').not.toContain('rhythm');
});

test('a record that cannot be read never stops an erase, and counts as gone', async () => {
  await connect();
  await passes(1);
  await call('POST', '/api/mind/questions', { remove: (await shown()).find(({ text }) => text.includes('Tuesday'))!.id });
  const ids = byTitle(app);
  const [damaged, whole, gone] = [ids.get('Weeks 1 to 4')!, ids.get('Weeks 5 to 8')!, ids.get('Travel list')!];
  for (const id of [damaged, whole, gone]) expect(app.store.getSetting('mind.questions')).toContain(id);
  // Neither broken text nor something that is no record.
  for (const [data, id] of [['{broken', gone], ['null', whole]] as const) {
    app.db.query('UPDATE records SET data = ? WHERE id = ?').run(data, damaged);
    const { token } = await call<{ token: string }>('GET', `/api/records/${id}/erase`);
    await call('POST', `/api/records/${id}/erase`, { token, confirm: true });
    expect(app.db.query('SELECT count(*) AS n FROM records WHERE id = ?').get(id)).toEqual({ n: 0 });
    for (const lost of [id, damaged]) expect(app.store.getSetting('mind.questions') ?? '').not.toContain(lost);
    if (id === gone) expect(app.store.getSetting('mind.questions')).toContain(whole);
  }
});

test('no hash of a name outlives the records it stood in', async () => {
  const add = (title: string, body: string) => app.store.createRecords('default-notes', [{ title, body }], 'user')[0]!.id;
  const [one, two, far] = [add('Boat list', 'Halden Works has the Boat hook 2'), add('Second list', 'Mara Quill has a Boat hook 3'), add('Olin Sayre papers', 'Nothing else')];
  const of = (who: string[], what: string, records: string[]): Finding => ({ kind: 'shared', score: 5, records, who, what, values: { one: 'Offer' }, days: [], quotes: [], near: [], sure: true });
  const hash = (words: string) => subjectOf(of([words], '', [])).who![0]!;
  // The last one is named after a file that is not among its records.
  const findings = [of(['Halden Works', 'Mara Quill'], 'Boat hook 3', [one, two]), of(['Mara Quill'], 'Second', [two]), of(['Olin Sayre papers'], 'Boat', [one])];
  const item = (found: Finding, at: number) => ({ place: at, item: { id: `id${at}`, role: 'surprise', text: `Who is ${found.who[0]}?`, from: found.records, near: [far], files: false, names: ['Second list'], keys: [findingKey(found)], about: [subjectOf(found)] } });
  app.store.setSetting('mind.questions', JSON.stringify({ form: 2, locale: 'en', at: Date.now(), items: [], removed: findings.map(item) }));
  const kept = () => app.store.getSetting('mind.questions') ?? '';
  for (const words of ['Halden Works', 'Mara Quill', 'Olin Sayre papers', 'Boat hook', 'Second']) expect(kept()).toContain(hash(words));
  const erase = async (id: string) => {
    const { token } = await call<{ token: string }>('GET', `/api/records/${id}/erase`);
    await call('POST', `/api/records/${id}/erase`, { token, confirm: true });
  };
  await erase(two);
  for (const words of ['Mara Quill', 'Olin Sayre papers', 'Second']) expect(kept()).not.toContain(hash(words));
  for (const { who, records } of findings) expect(kept()).not.toMatch(new RegExp([findingKey(findings[0]!), findingKey(findings[1]!), findingKey(findings[2]!), who[0]!, records.at(-1) === two ? two : far, 'id[0-9]', 'Second'].join('|')));
  // What the first list still says itself is known, so the question stays away.
  const [first, last] = (JSON.parse(kept()) as { removed: { item: { about: Subject[] } }[] }).removed.map(({ item: { about: [subject] } }) => subject!);
  expect(first).toEqual({ kind: 'shared', records: [one], who: [hash('Halden Works')], what: hash('Boat hook') });
  expect(last).toEqual({ kind: 'shared', records: [one], what: hash('Boat') });
  expect(sameSubject(first!, subjectOf(of(['Halden Works'], 'Boat hook 9', [one, far])))).toBe(true);
  expect(sameSubject(first!, subjectOf(of(['Lena Osei'], 'Boat hook 9', [one])))).toBe(false);
  await erase(far);
  expect(kept()).toContain(hash('Halden Works'));
  await erase(one);
  expect(kept()).toBe('');
});

test('Undo after the switch was turned off brings back no words of a model', async () => {
  await connect();
  about = '"kind":"rhythm"';
  await set({ ai: true, aiDaily: 100 });
  await set({ aiQuestions: true });
  await passes();
  const { id } = (await shown()).find(({ text }) => text === WORDED)!;
  await call('POST', '/api/mind/questions', { remove: id });
  await set({ aiQuestions: false });
  expect((await texts()).filter((text) => text.includes('Tuesday'))).toEqual([]);
  await call('POST', '/api/mind/questions', { restore: id });
  expect((await shown()).filter(({ text, worded }) => worded || !text || text === WORDED)).toEqual([]);
  // What it was about may be asked again, in plain words.
  expect((await texts()).filter((text) => text.includes('Tuesday'))).toHaveLength(1);
  await passes(1);
  expect((await shown()).some(({ worded }) => worded)).toBe(false);
});

test('turning the switch off leaves no words of a model behind, and one that still stands in a box is known as offered', async () => {
  await connect();
  about = '"kind":"rhythm"';
  await set({ ai: true, aiDaily: 100 });
  await set({ aiQuestions: true });
  await passes();
  expect(app.store.getSetting('mind.questions')).toContain(WORDED);
  const behind = recordsBehind(app.store, WORDED);
  expect(behind.length).toBeGreaterThan(1);
  await set({ aiQuestions: false });
  expect(app.store.getSetting('mind.questions')).not.toContain('second look');
  expect([wasOffered(app.store, WORDED), recordsBehind(app.store, WORDED)]).toEqual([true, behind]);
  expect(wasOffered(app.store, 'What else is there?')).toBe(false);
  // Also when the plain ones had taken their place before.
  const kept = JSON.parse(app.store.getSetting('mind.questions')!) as { before: object[] };
  app.store.setSetting('mind.questions', JSON.stringify({ ...kept, before: [{ text: WORDED, from: behind }] }));
  await set({ ai: false });
  expect(app.store.getSetting('mind.questions')).not.toContain('second look');
});

test('when all are taken away others take their place, and none comes back', async () => {
  await connect();
  await passes(1);
  const gone = new Set<string>();
  for (let round = 0; round < 60; round += 1) {
    const list = await shown();
    const next = list.at(-1);
    if (!next) break;
    expect(gone.has(next.text)).toBe(false);
    gone.add(next.text);
    await call('POST', '/api/mind/questions', { remove: next.id });
  }
  expect(gone.size).toBeGreaterThan(4);
  expect(await shown()).toEqual([]);
});

test('a question says that a model wrote it, and turning the switch off brings the plain ones back', async () => {
  await connect();
  await passes(1);
  const plain = await texts();
  expect((await shown()).some(({ worded }) => worded)).toBe(false);
  await set({ ai: true, aiDaily: 100 });
  await set({ aiQuestions: true });
  await passes();
  expect((await shown()).filter(({ worded }) => worded).map(({ text }) => text)).toEqual([WORDED]);
  await set({ aiQuestions: false });
  expect(await texts()).toEqual(plain);
  await passes(2);
  expect([asks(), await texts()]).toEqual([1, plain]);
  // A new yes is a wish for better ones.
  await set({ aiQuestions: true });
  await passes();
  expect([asks(), (await texts()).includes(WORDED)]).toEqual([2, true]);
  // Stop takes them back too.
  await set({ ai: false });
  expect(await texts()).toEqual(plain);
});

test('a new yes to background AI for another place leaves the old yes to questions behind', async () => {
  await set({ ai: true });
  await set({ aiQuestions: true });
  expect(app.mind.settings().aiQuestions).toBe(true);
  await set({ ai: true });
  expect(app.mind.settings().aiQuestions).toBe(true);
  // The same as a yes that was given for another provider.
  app.store.setSetting('mind.told.questions', JSON.stringify(['openai cloud']));
  await set({ ai: true });
  expect(app.store.getSetting('mind.told.questions')).toBeNull();
});

test('a record from a time that is still to come does not keep a model from wording', async () => {
  await connect();
  await passes(1);
  app.db.query("UPDATE records SET updated_at = ? WHERE id = (SELECT id FROM records WHERE collection_id = 'mind-library' ORDER BY id LIMIT 1)").run(Date.now() + 86_400_000);
  await set({ ai: true, aiDaily: 100 });
  await set({ aiQuestions: true });
  await passes();
  expect([asks(), (await texts()).includes(WORDED)]).toEqual([1, true]);
  // One that changes afterwards takes its questions along, as before.
  app.db.query('UPDATE records SET updated_at = ?').run(Date.now() + 172_800_000);
  expect(await shown()).toEqual([]);
});

test('an offered question is no sign of who the person is, and a copy of its chat still knows it', () => {
  const add = (thread: string, turn: string, seq: number, question: string) => app.db.query("INSERT INTO chat_turns (id, thread_id, seq, question, answer, sources, provider, model, created_at) VALUES (?, ?, ?, ?, 'x', '[]', 'p', 'm', ?)").run(turn, thread, seq, question, Date.now());
  app.db.query("INSERT INTO chat_threads (id, title, pinned, scope, provider, model, created_at, updated_at) VALUES ('c', 'Boats', 0, '{\"kind\":\"all\"}', NULL, NULL, 1, 1)").run();
  add('c', 'own', 1, 'How do I row well?');
  add('c', 'offered', 2, 'Who has the second key?');
  markOffered(app.store, 'c', 'offered', 1);
  const read = evidenceFor({ store: app.store, field: 'preferences', options: { datasets: [], sources: [], chats: true }, now: Date.now(), me: null, roots: [], near: [] } as never);
  expect(read.map(({ text }) => text).join()).toContain('row well');
  expect(read.map(({ text }) => text).join()).not.toContain('second key');
  const { created_at: createdAt } = app.db.query("SELECT created_at FROM chat_turns WHERE id = 'offered'").get() as { created_at: number };
  const copy = copyChat(app.store, { id: 'c', title: 'Boats', scope: { kind: 'all' }, provider: null, model: null } as unknown as ChatThread, { id: 'offered', createdAt });
  const turns = app.db.query('SELECT id, question FROM chat_turns WHERE thread_id = ? ORDER BY seq').all(copy) as { id: string; question: string }[];
  expect(turns.map(({ id }) => isMarked(app.store, id))).toEqual([false, true]);
});

test('the name of a chat is never sent as the words of the person, whoever wrote it', () => {
  const add = (thread: string, title: string, questions: string[], offered = false) => {
    app.db.query("INSERT INTO chat_threads (id, title, pinned, scope, provider, model, created_at, updated_at) VALUES (?, ?, 0, '{\"kind\":\"all\"}', NULL, NULL, 1, 1)").run(thread, title);
    questions.forEach((question, at) => app.db.query("INSERT INTO chat_turns (id, thread_id, seq, question, answer, sources, provider, model, created_at) VALUES (?, ?, ?, ?, 'x', '[]', 'p', 'm', ?)").run(`${thread}${at}`, thread, at + 1, question, Date.now()));
    if (offered) markOffered(app.store, thread, `${thread}0`, 1);
  };
  const lent = 'Why does Mara Quill appear so often on Tuesdays beside the North ferry and the second key?';
  add('a', titleFrom(lent), [lent, 'How do I row well?'], true);
  add('b', 'Named by a model: ferry habits', ['Which boat is mine?']);
  add('c', titleFrom(lent), [lent], true);
  const evidence = evidenceFor({ store: app.store, field: 'preferences', options: { datasets: [], sources: [], chats: true }, now: Date.now(), me: null, roots: [], near: [] } as never);
  const request = buildRequest({ kind: 'me', field: 'preferences', locale: 'en', today: '2026-12-24', name: '', names: [], current: '', evidence })!;
  expect(request.prompt).toContain('How do I row well?');
  expect(request.prompt).toContain('Which boat is mine?');
  expect(`${request.system}${request.prompt}`).not.toMatch(/Mara Quill|ferry|"title"/);
  // The person still sees which chat it was.
  expect(Object.fromEntries(request.sources.map(({ key, title }) => [key, title]))).toEqual({ 'chat:a': titleFrom(lent), 'chat:b': 'Named by a model: ferry habits' });
});

const finding: Finding = { kind: 'shared', score: 5, records: ['a'], who: ['Halden Works'], values: { one: 'Offer' }, days: [], quotes: [{ record: 'a', text: 'Halden Works, Mara Quill' }], near: [], sure: true };
test('signs nobody sees and dots that only look like others are refused', () => {
  const say = (text: string) => readQuestions(JSON.stringify({ questions: [{ role: 'surprise', n: [1], text }] }), [finding], 'en', 2).length;
  expect(say('What does Mara Quill have to do with Halden Works?')).toBe(1);
  for (const sign of ['\u202E', '\u2066', '\u200B', '\u0085', '\u2028', '\u00AD']) expect([sign, say(`What does Mara ${sign}Quill have to do with Halden Works?`)]).toEqual([sign, 0]);
  expect(say('Why does Mara Quill go to halden\u2024com so often?')).toBe(0);
});

test('a Vietnamese statement is no question because one of its words is a no', () => {
  for (const text of ['Mara Quill không trả tiền cho Halden Works?', 'Mara Quill hay lấy tiền của Halden Works?', 'Không ai trả tiền cho Halden Works?', 'Mara Quill chưa có gì ở Halden Works?', 'Ngày nào Mara Quill cũng đến Halden Works?',
    'Mara Quill lấy tiền của Halden Works đúng không?', 'Mấy bao này là của Halden Works?', 'Ai cũng biết Mara Quill lấy tiền?']) expect([text, isQuestion(text, 'vi')]).toEqual([text, false]);
  for (const text of ['Vì sao Mara Quill không trả tiền cho Halden Works?', 'Ai chưa trả tiền cho Halden Works?', 'Hóa đơn nào của Halden Works chưa được trả?', 'Mara Quill đã trả tiền cho Halden Works chưa?', 'Số tiền của Halden Works có đúng không?',
    'Có phải Mara Quill làm ở Halden Works không?', 'Mara Quill liên quan thế nào đến Halden Works?', 'Halden Works đã nhận bao nhiêu tiền?', 'Tiền của Halden Works đã đi đâu?', 'Tại sao Mara Quill cũng có trong Offer?']) expect([text, isQuestion(text, 'vi')]).toEqual([text, true]);
});
