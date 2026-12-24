import { afterEach, expect, test } from 'bun:test';
import { QueryClient } from '@tanstack/react-query';
import type { ChatDetail, ChatObservation } from '../src/chat/types';
import type { Erased } from '../src/data/erase-types';
import { LIBRARY } from '../src/mind/types';
import { ApiError } from '../src/ui/api';
import { replaceDraft } from '../src/ui/chat-api';
import { type ChatFile, filesOf, pastedFiles, readFiles, takesFiles, withoutRecords } from '../src/ui/chat-files';
import { ChatSession, type Submission } from '../src/ui/components/conversation-session';
import { viFiles } from '../src/ui/i18n/vi-files';
import { enFiles } from '../src/ui/i18n/en-files';
import { withoutErased } from '../src/ui/window-chat';
import { png } from './picture-files';

const real = globalThis.fetch;
afterEach(() => { globalThis.fetch = real; });
const clipboard = (files: File[], text: Record<string, string> = {}) => ({ files: Object.assign([...files], { item: () => null }) as unknown as FileList, getData: (type: string) => text[type] ?? '' });
const names = (files: File[]) => files.map(({ name }) => name);
const text = (name: string, words = 'The baker asks for a third tray.') => new File([words], name);
const observed: ChatObservation = { scope: { kind: 'all' }, studio: [] } as unknown as ChatObservation;
const waiting = (name: string): ChatFile => ({ id: name, name, kind: 'text', bytes: 5, file: text(name) });

test('files in the clipboard are taken, and copied text stays text', () => {
  const shot = new File(['x'], 'image.png', { type: 'image/png' });
  const now = new Date(2026, 11, 24, 9, 5, 7);
  expect(names(pastedFiles(clipboard([shot]), now))).toEqual(['Screenshot 2026-12-24 09.05.07.png']);
  expect(names(pastedFiles(clipboard([shot, shot]), now))).toEqual(['Screenshot 2026-12-24 09.05.07.png', 'Screenshot 2026-12-24 09.05.07 2.png']);
  // A picture copied on a web page brings its address as HTML, and no words.
  expect(pastedFiles(clipboard([shot], { 'text/html': '<img src="https://example.com/a.png">' }))).toHaveLength(1);
  // Finder adds the name as text.
  expect(names(pastedFiles(clipboard([text('plan.docx')], { 'text/plain': 'plan.docx' })))).toEqual(['plan.docx']);
  // Word, Excel and Pages add a picture of the words.
  expect(pastedFiles(clipboard([shot], { 'text/plain': 'Tray\t35', 'text/html': '<table>' }))).toEqual([]);
  expect(pastedFiles(clipboard([], { 'text/plain': 'words' }))).toEqual([]);
});

test('each file that is not taken is named with its reason, and no more than five go with one question', async () => {
  const { files, problems } = await readFiles([text('a.txt'), new File(['<svg/>'], 'b.svg'), new File([png(60_000, 60_000) as BlobPart], 'c.png'), new File([], 'd.txt'), text('../../e.md')], 0);
  expect(files.map(({ name, kind }) => [name, kind])).toEqual([['a.txt', 'text'], ['e.md', 'text']]);
  expect(problems).toEqual([{ key: 'files.unknown', name: 'b.svg' }, { key: 'files.pixels', name: 'c.png' }, { key: 'files.empty', name: 'd.txt' }]);
  const more = await readFiles([1, 2, 3, 4].map((n) => text(`${n}.txt`)), 3);
  expect(more.files).toHaveLength(2);
  expect(more.problems).toEqual([{ key: 'files.most', name: '3.txt' }]);
  for (const { key } of [...problems, ...more.problems]) { expect(enFiles[key]).toBeTruthy(); expect(viFiles[key]).toBeTruthy(); }
});

test('a chat that is limited to other records takes no files', () => {
  expect([undefined, { kind: 'all' as const }, { kind: 'collections' as const, ids: ['a', LIBRARY] }].every(takesFiles)).toBe(true);
  expect([{ kind: 'collections' as const, ids: ['a'] }, { kind: 'records' as const, ids: ['a'] }].some(takesFiles)).toBe(false);
});

/** Answers like the server: each file becomes a record. `refuse` fails that upload once. */
function server(refuse?: string) {
  const uploads: string[] = [];
  let left = refuse;
  globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
    if (!String(input).startsWith('/api/chat-files')) return Response.json({ error: 'not_found' }, { status: 404 });
    const { name } = JSON.parse(String(init!.body)) as { name: string };
    uploads.push(name);
    if (left === name) { left = undefined; return Response.json({ error: 'data_file_heavy' }, { status: 413 }); }
    return Response.json({ cut: false, existed: false, original: { id: `raw-${name}`, record: `record-${name}`, title: name, name, collectionId: LIBRARY, bytes: 5, mime: 'text/plain', text: true } });
  }) as typeof fetch;
  return uploads;
}
const ask = (files: ChatFile[], more: Partial<Submission> = {}): Submission => ({ id: 'q1', question: 'What does it say?', provider: 'lmstudio', model: 'm', thinking: 'standard', locale: 'en', observed, files, from: { kind: 'draft' }, ...more });

test('files are saved before the question goes, their ids go with it, and trying again saves none twice', async () => {
  const uploads = server('b.txt');
  const client = new QueryClient();
  const bodies: { page?: unknown }[] = [];
  const io = { pause: async () => {}, stream: async (_path: string, { body }: { body: object }) => { bodies.push(body); throw new ApiError('local_offline'); } } as unknown as Parameters<ChatSession['send']>[2];
  const session = new ChatSession('files-1');
  const files = [waiting('a.txt'), waiting('b.txt')];
  session.compose((state) => ({ ...state, draft: { text: 'What does it say?', files } }));
  expect(session.drafting).toBe(true);
  expect(await session.send(client, ask(files), io)).toMatchObject({ state: 'failed', error: { code: 'data_file_heavy' } });
  // The second file could not be read, so nothing was asked. The message keeps both.
  expect(bodies).toEqual([]);
  const [failed] = session.read().composer.failures;
  expect(failed!.files).toHaveLength(2);
  expect(session.read().composer.draft).toEqual({ text: '' });
  await session.send(client, ask(failed!.files!, { page: { kind: 'record', id: 'behind' }, from: { kind: 'failed', id: 'q1' } }), io);
  expect(uploads).toEqual(['a.txt', 'b.txt', 'b.txt']);
  // In place of the page behind the window.
  expect(bodies).toMatchObject([{ page: { kind: 'files', ids: ['record-a.txt', 'record-b.txt'] } }]);
  expect(files.every(({ file }) => !file)).toBe(true);
});

test('nothing is saved when the model is gone, and stopping leaves the files with the message', async () => {
  const uploads = server();
  const io = { pause: async () => {}, stream: async () => { throw new Error('not reached'); } } as unknown as Parameters<ChatSession['send']>[2];
  const client = new QueryClient();
  const session = new ChatSession('files-2');
  expect(await session.send(client, ask([waiting('a.txt')], { check: async () => { throw new ApiError('chat_model_gone'); } }), io)).toMatchObject({ state: 'failed' });
  expect(uploads).toEqual([]);
  globalThis.fetch = ((_input: unknown, init?: RequestInit) => new Promise((_, reject) => { init!.signal!.addEventListener('abort', () => reject(init!.signal!.reason)); setTimeout(() => session.stop()); })) as typeof fetch;
  expect(await session.send(client, ask([waiting('c.txt')], { id: 'q2' }), io)).toMatchObject({ state: 'failed', error: undefined });
  expect(session.read().composer.failures.at(-1)).toMatchObject({ id: 'q2', files: [{ name: 'c.txt' }] });
});

test('a record that was deleted for good leaves every chat, and a file that was never saved stays', () => {
  const session = new ChatSession('files-3');
  const saved: ChatFile = { id: '1', name: 'gone.pdf', record: 'r1' };
  const own = waiting('own.txt');
  session.compose((state) => ({ ...replaceDraft({ ...state, draft: { text: 'typed', files: [saved] } }, { text: 'edited', editing: 't1', files: [saved, own] }) }));
  session.forgetErased(false, ['r1']);
  expect(session.read().composer.draft).toMatchObject({ text: 'edited', files: [own] });
  expect(session.read().composer.aside).toMatchObject({ text: 'typed', files: undefined });
  expect(withoutRecords([saved], ['r1'])).toBeUndefined();
  expect(withoutRecords([saved], ['r2'])).toEqual([saved]);
});

test('in the window, a deletion for good takes the file and the quote out of a question that goes on', () => {
  const kept = { id: 'b', name: 'b.txt', record: 'record-b' } as ChatFile;
  const item = { id: 'q', text: '> Old words\n\nWhat is this?', state: 'working', asked: true, files: [{ id: 'a', name: 'a.txt', record: 'record-a' } as ChatFile, kept] } as const;
  const { items } = withoutErased({ items: [{ ...item, files: [...item.files] }] }, { records: ['record-a'], chats: [] } as unknown as Erased);
  expect(items).toEqual([{ ...item, text: 'What is this?', files: [kept] }]);
});

test('writing a stored question again starts with its files', () => {
  const turn = { page: { kind: 'files', total: 2, deleted: 1, narrowed: false, records: [{ id: 'r1', title: 'Oven offer', collectionId: LIBRARY }] } } as unknown as ChatDetail['turns'][number];
  expect(filesOf(turn)).toEqual([{ id: 'r1', record: 'r1', name: 'Oven offer' }]);
  expect(filesOf({ page: { ...turn.page!, kind: 'record' } })).toEqual([]);
  // When it was asked, not when its answer was stored. An answer from before only knows the second.
  expect(filesOf({ ...turn, createdAt: 9 })[0]!.asked).toBe(9);
  expect(filesOf({ page: { ...turn.page!, time: 5 }, createdAt: 9 })[0]!.asked).toBe(5);
});
