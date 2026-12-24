import { afterEach, expect, spyOn, test } from 'bun:test';
import { openApp } from '../src/app';
import { pictureReader } from '../src/data/picture-words';
import type { UnreadSource } from '../src/mind/import-many';
import { LIBRARY } from '../src/mind/types';
import { dispatch } from '../src/server/router';
import { addGroups, stopAdding } from '../src/ui/lib/adding-files';
import { droppedItems, FOLDER_MOST, hasSources } from '../src/ui/lib/dropped-items';
import { droppedFiles } from '../src/ui/lib/import-files';
import { memoryKeychain, temporaryHome } from './helpers';

type Tree = { [name: string]: Tree | string | null };
const page = globalThis as { lumenFiles?: { path(file: File): string } };
afterEach(() => { delete page.lumenFiles; });

/** What a browser hands over for these: a text is a file, null is one it cannot open. Folders are given in parts of 100. */
function dropped(tree: Tree) {
  const entry = (name: string, inside: Tree | string | null): object => inside === null || typeof inside === 'string'
    ? { name, isFile: true, isDirectory: false, file: (give: (file: File) => void, fail: (error: Error) => void) => inside === null ? fail(new Error('closed')) : give(new File([inside], name)) }
    : { name, isFile: false, isDirectory: true, createReader: () => {
      const left = Object.entries(inside);
      return { readEntries: (give: (some: object[]) => void) => setTimeout(() => give(left.splice(0, 100).map(([child, more]) => entry(child, more))), 0) };
    } };
  let open = true;
  const items = Object.entries(tree).map(([name, inside]) => ({
    kind: 'file', webkitGetAsEntry: () => open ? entry(name, inside) : null, getAsFile: () => open ? new File([typeof inside === 'string' ? inside : ''], name) : null,
  }));
  // A browser takes everything back once the event is over.
  setTimeout(() => { open = false; }, 0);
  return { items: [{ kind: 'string', getAsFile: () => null, webkitGetAsEntry: () => null }, ...items] } as unknown as DataTransfer;
}

test('a browser gives the files of every folder, however many, without folders of programs and hidden files', async () => {
  const many = Object.fromEntries(Array.from({ length: 230 }, (_, at) => [`note-${at}.md`, 'x']));
  const { paths, groups } = await droppedItems(dropped({
    Harbour: { ...many, Minutes: { 'one.md': 'One.', '.DS_Store': 'x' }, node_modules: { 'a.js': 'x' }, '.git': { config: 'x' }, 'closed.md': null },
    Library: { 'shelf.md': 'Oak.' }, 'loose.md': 'Loose.', 'old.zip': 'x',
  }));
  expect(paths).toEqual([]);
  expect(groups.map(({ name, files, over }) => [name, files.length, over])).toEqual([[undefined, 2, 0], ['Harbour', 232, 0], ['Library', 1, 0]]);
  const harbour = groups[1]!.files;
  expect(harbour.at(-1)!.path).toBe('Harbour/Minutes/one.md');
  expect(harbour.find(({ file }) => !file)!.path).toBe('Harbour/closed.md');
});

test('a folder with more files than Lumen reads says how many stayed out', async () => {
  const { groups: [group] } = await droppedItems(dropped({ Huge: Object.fromEntries(Array.from({ length: FOLDER_MOST + 7 }, (_, at) => [`${at}.md`, 'x'])) }));
  expect([group!.files.length, group!.over]).toEqual([FOLDER_MOST, 7]);
});

test('a project dropped in a browser comes without what its programs made, and its code waits apart, however little there is', async () => {
  const code = (count: number) => Object.fromEntries(Array.from({ length: count }, (_, at) => [`part-${at}.ts`, 'x']));
  const { groups } = await droppedItems(dropped({
    Small: { 'package.json': '{}', '.gitignore': 'private/\n*.log.md\n', bin: { 'a.ts': 'x' }, private: { 'a.md': 'x', 'c.ts': 'x' }, src: { 'b.log.md': 'x', ...code(2) } },
    Large: { 'readme.md': 'Large.', bin: { 'list.md': 'x' }, src: code(201) },
  }));
  expect(groups.map(({ name, files, code, made }) => [name, files.length, code?.files.length, made])).toEqual([['Small', 3, 2, 2], ['Large', 2, 201, undefined]]);
  expect(groups[0]!.code).toMatchObject({ files: [{ path: 'Small/src/part-0.ts' }, { path: 'Small/src/part-1.ts' }], over: 0 });
  expect(await groups[0]!.code!.files[0]!.file!.text()).toBe('x');
  // Documents come along, whatever the .gitignore says.
  expect(groups[0]!.files.slice(0, 3).map(({ path }) => path)).toEqual(['Small/package.json', 'Small/private/a.md', 'Small/src/b.log.md']);
  expect(groups[1]!.files.map(({ path }) => path)).toEqual(['Large/readme.md', 'Large/bin/list.md']);
  const { groups: [long] } = await droppedItems(dropped({ Long: { '.gitignore': 'x\n'.repeat(40_000), 'x.ts': 'x' } }));
  expect(long).toMatchObject({ files: [], code: { files: [{ path: 'Long/x.ts' }] }, unfollowed: 1 });
  // Together no more than Lumen reads from a connected folder.
  const { groups: [full] } = await droppedItems(dropped({ Full: { ...Object.fromEntries(Array.from({ length: FOLDER_MOST - 1 }, (_, at) => [`${at}.md`, 'x'])), ...code(3) } }));
  expect([full!.files.length, full!.over, full!.code!.files.length, full!.code!.over]).toEqual([FOLDER_MOST - 1, 0, 1, 2]);
  // One that was dropped by itself was chosen.
  expect((await droppedItems(dropped({ 'tide.ts': 'x' }))).groups).toMatchObject([{ files: [{}] }]);
});

test('the form for adding gets the code inside a folder apart, and a single file as it is', async () => {
  const tree = { Harbour: { 'plan.md': 'x', src: { 'tide.ts': 'x' } }, 'quay.py': 'x' };
  const apart: string[] = [];
  const transfer = () => Object.assign(dropped(tree), { files: [] });
  const files = await droppedFiles(transfer(), undefined, (code) => apart.push(...code.map(({ name }) => name)));
  expect([files.map(({ name }) => name), apart]).toEqual([['plan.md', 'quay.py'], ['tide.ts']]);
  expect(await droppedFiles(transfer())).toHaveLength(3);
});

test('in the desktop app folders and zips are connected by their place, and other files are added', async () => {
  page.lumenFiles = { path: (file) => `/places/${file.name}` };
  const { paths, groups } = await droppedItems(dropped({ Harbour: { 'a.md': 'A.' }, Library: {}, 'old.zip': 'x', 'loose.md': 'Loose.' }));
  expect(paths).toEqual(['/places/Harbour', '/places/Library', '/places/old.zip']);
  expect(groups.map(({ name, files }) => [name, files.map(({ file }) => file!.name)])).toEqual([[undefined, ['loose.md']]]);
  // A file without a place, such as one that a script made, is added like any other.
  page.lumenFiles = { path: () => '' };
  expect(await droppedItems(dropped({ 'old.zip': 'x' }))).toMatchObject({ paths: [], groups: [{ files: [{}] }] });
});

test('only folders and zips are taken for sources', () => {
  const trees: Tree[] = [{ Harbour: {} }, { 'old.ZIP': 'x' }, { 'a.md': 'x', Library: {} }, { 'a.md': 'x', 'b.pdf': 'x' }];
  expect(trees.map((tree) => hasSources(dropped(tree)))).toEqual([true, true, true, false]);
});

test('the files of dropped folders become records, and each that does not is listed with its folder and reason', async () => {
  const { home, cleanup } = temporaryHome();
  const app = openApp(home, { keychain: memoryKeychain(), logsPath: ':memory:' });
  const sent: { path: string; bytes: number }[] = [];
  let stopAt = Infinity;
  const fetching = spyOn(globalThis, 'fetch').mockImplementation((async (path: string, init: RequestInit) => {
    sent.push({ path, bytes: String(init.body).length });
    if (sent.length === stopAt) stopAdding();
    const request = new Request(`http://localhost${path}`, init);
    try { return Response.json(await dispatch(app.routes, request)); } catch (error) { return Response.json({ error: (error as { code: string }).code }, { status: 400 }); }
  }) as typeof fetch);
  try {
    const drop = (tree: Tree) => droppedItems(dropped(tree)).then(({ groups }) => addGroups(groups));
    const result = await drop({
      Harbour: { 'plan.md': 'Opens in spring.', 'empty.md': '', 'quay.mp3': 'x'.repeat(5_000), 'sign.jpg': 'x', 'closed.md': null, 'server_password.txt': 'invented', 'broken.docx': 'x' },
      Library: { Minutes: { 'plan.md': 'Oak shelves.' } },
    });
    expect(result).toMatchObject({ added: 2, cut: [], stopped: false });
    expect(result.unread).toHaveLength(6);
    expect(app.store.listRecords(LIBRARY).records.map(({ data }) => [data.title, data.text]).sort()).toEqual([['plan', 'Oak shelves.'], ['plan', 'Opens in spring.']]);
    const { sources } = await dispatch(app.routes, new Request('http://localhost/api/mind/unread')) as { sources: UnreadSource[] };
    expect(Object.fromEntries(sources.flatMap(({ files }) => files.map(({ path, reason }) => [path, reason])))).toEqual({
      'Harbour/empty.md': 'data_empty_text', 'Harbour/quay.mp3': 'data_media_needs_setup', 'Harbour/sign.jpg': pictureReader() ? 'data_file_invalid' : 'data_media_needs_setup', 'Harbour/closed.md': 'mind_no_access', 'Harbour/server_password.txt': 'mind_secret', 'Harbour/broken.docx': 'data_file_invalid',
    });
    // Sound is not read, so its bytes stay where they are.
    expect(Math.max(...sent.map(({ bytes }) => bytes))).toBeLessThan(1_000);
    // Stopping leaves out what has not been sent.
    stopAt = sent.length + 3;
    expect(await drop({ More: Object.fromEntries(Array.from({ length: 50 }, (_, at) => [`${at}.md`, `Note ${at}`])) })).toMatchObject({ added: 3, stopped: true });
    expect(sent).toHaveLength(stopAt);
    // The next drop starts afresh.
    expect(await drop({ Last: { 'a.md': 'Afterwards.' } })).toMatchObject({ added: 1, stopped: false });
    for (const folder of ['../a.md', 'Harbour//a.md', '/etc/a.md']) await expect(dispatch(app.routes, new Request('http://localhost/api/mind/files', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'a.md', data: 'YQ==', folder }),
    }))).rejects.toMatchObject({ code: 'invalid_request' });
  } finally {
    fetching.mockRestore();
    app.close();
    cleanup();
  }
}, 30_000);

test('a dropped folder is read whatever its own name is, but not the keys and hidden folders inside it', async () => {
  const { home, cleanup } = temporaryHome();
  const app = openApp(home, { keychain: memoryKeychain(), logsPath: ':memory:' });
  try {
    const add = (path: string) => app.mind.sources.file(path.split('/').at(-1)!, Buffer.from(`Text of ${path}`), path);
    await add('Library/plan.md');
    // The first has no kind that Lumen reads. The others would be read if their place and name were not looked at.
    await expect(add('Library/.ssh/config')).rejects.toMatchObject({ code: 'data_file_format' });
    for (const path of ['Library/.ssh/notes.md', 'Library/server_password.txt', 'Library/Library/deep.md']) await expect(add(path)).rejects.toMatchObject({ code: 'mind_secret' });
    expect(app.store.listRecords(LIBRARY).records.map(({ data }) => data.text)).toEqual(['Text of Library/plan.md']);
  } finally {
    app.close();
    cleanup();
  }
}, 30_000);
