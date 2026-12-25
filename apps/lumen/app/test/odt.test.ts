import { expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openApp } from '../src/app';
import { ODT } from '../src/data/office-types';
import { extractDocument, READ_LIMITS } from '../src/data/text-extract';
import { decodePart, readXml, wordsIn } from '../src/data/xml-tree';
import { LIBRARY, type Source } from '../src/mind/types';
import { memoryKeychain, temporaryHome } from './helpers';
import { openFile, openParts, row } from './open-files';
import { packedLast } from './slide-files';

const read = async (bytes: Buffer, limits = READ_LIMITS) => (await extractDocument(bytes, ODT, undefined, limits)).text;

test('a text document is read with its headings, lists, tables, links, notes and comments', async () => {
  const automatic = `<text:list-style style:name="L1"><text:list-level-style-number text:level="1" style:num-format="1" text:start-value="3"/><text:list-level-style-bullet text:level="2"/></text:list-style>`;
  const meta = `<dc:title>Kế hoạch bến cảng</dc:title><meta:initial-creator>Mai</meta:initial-creator><dc:creator>An</dc:creator><meta:creation-date>2026-11-02T10:15:33.12</meta:creation-date><dc:date>2026-11-03</dc:date><meta:keyword>quay</meta:keyword><meta:keyword>crane</meta:keyword><meta:user-defined meta:name="Client">Harbour &amp; Sons</meta:user-defined>`;
  const styles = `<office:master-styles><style:master-page><style:header><text:p>Harbour office</text:p></style:header><style:footer><text:p><text:page-number>1</text:page-number></text:p></style:footer></style:master-page></office:master-styles>`;
  const text = await read(openFile('text', `
    <text:sequence-decls><text:sequence-decl text:name="Table"/></text:sequence-decls>
    <text:tracked-changes><text:changed-region><text:deletion><text:p>Taken out</text:p></text:deletion></text:changed-region></text:tracked-changes>
    <text:table-of-content><text:index-body><text:p>Costs 1</text:p></text:index-body></text:table-of-content>
    <text:h text:outline-level="1">Đường   Nguyễn Huệ</text:h>
    <text:p>Opens<text:s text:c="2"/>in <text:span>spring</text:span>,<text:line-break/>see <text:a xlink:href="https://example.com/quay">the page</text:a> and <text:a xlink:href="#Costs">below</text:a>.<text:note text:note-class="footnote"><text:note-citation>1</text:note-citation><text:note-body><text:p>If the ice is gone.</text:p></text:note-body></text:note> Then<office:annotation><dc:creator>Mai</dc:creator><dc:date>2026-11-04T08:00:00</dc:date><text:p>Sure?</text:p></office:annotation> we go.</text:p>
    <text:p/>
    <text:list text:style-name="L1"><text:list-item><text:p>Survey</text:p><text:list><text:list-item><text:p>Divers</text:p></text:list-item></text:list></text:list-item><text:list-item><text:p>Build</text:p></text:list-item></text:list>
    <text:list><text:list-item><text:list><text:list-item><text:h text:outline-level="2">Costs</text:h></text:list-item></text:list></text:list-item></text:list>
    <table:table table:name="Table1"><table:table-column/><table:table-header-rows>${row('Item', 'Price')}</table:table-header-rows>${row('Cần cẩu', '1200', '')}${row('', '')}</table:table>
    <text:p><draw:frame><draw:image xlink:href="https://example.com/a.png"/><svg:title>a.png</svg:title><svg:desc>The old crane</svg:desc></draw:frame><draw:frame><draw:text-box><text:p>In a box</text:p></draw:text-box></draw:frame></text:p>`, { automatic, meta, styles }));
  expect(text).toBe([
    'Title: Kế hoạch bến cảng', 'Keywords: quay, crane', 'Author: Mai', 'Changed by: An', 'Created: 2026-11-02', 'Changed: 2026-11-03', 'Client: Harbour & Sons', '',
    '# Đường Nguyễn Huệ', '',
    'Opens  in spring,\nsee the page (https://example.com/quay) and below.[1] Then we go.', '', '[1] If the ice is gone.', '', 'Comment (Mai, 2026-11-04): Sure?', '',
    '3. Survey\n  - Divers\n4. Build', '',
    '## Costs', '',
    'Item\tPrice\nCần cẩu\t1200', '',
    'Picture: The old crane', '', 'In a box', '',
    'Page header: Harbour office',
  ].join('\n'));
}, 30_000);

test('a document without words gives no text. One that is broken, locked or something else is refused with the reason', async () => {
  expect(await read(openFile('text', '<text:p/>', { meta: '<dc:title>Empty</dc:title>' }))).toBe('');
  const parts = openParts('text', '<text:p>Here</text:p>');
  const { 'content.xml': _, ...without } = parts;
  // Damage beside the text does not cost the text.
  expect(await read(packedLast({ ...parts, 'meta.xml': '<office:meta', 'styles.xml': 'x' }))).toBe('Not read: styles.xml (damaged), meta.xml (damaged)\n\nHere');
  for (const bytes of [Buffer.from('not a document'), packedLast(without), openFile('spreadsheet', ''), packedLast({ ...parts, 'content.xml': '<a><b></a>' }), packedLast({ ...parts, 'content.xml': String(parts['content.xml']).slice(0, -30) })]) {
    await expect(read(bytes)).rejects.toMatchObject({ code: 'data_file_invalid' });
  }
  const locked = '<m:manifest xmlns:m="m"><m:file-entry m:full-path="content.xml"><m:encryption-data/></m:file-entry></m:manifest>';
  await expect(read(packedLast({ ...parts, 'content.xml': 'x', 'META-INF/manifest.xml': locked }))).rejects.toMatchObject({ code: 'data_file_locked' });
}, 60_000);

test('what a person does not see is left out and named, and no mark turns the text around', async () => {
  const automatic = '<style:style style:name="T1" style:family="text"><style:text-properties text:display="none"/></style:style>';
  expect(await read(openFile('text', '<text:p>Pay <text:span text:style-name="T1">nothing </text:span>on\u202e Mon\u{e0041}day</text:p><text:section text:display="none"><text:p>Secret</text:p></text:section>', { automatic })))
    .toBe('Not read: hidden text\n\nPay on Monday');
  const wide = await read(openFile('text', `<table:table>${row(...Array.from({ length: 101 }, (_, at) => `c${at}`))}</table:table>`));
  expect(wide).toStartWith('Not read: the columns of a table after the first 100\n\nc0\tc1\t');
  expect(wide).toEndWith('\tc99');
  const frame = (inside: string) => `<draw:frame>${inside}</draw:frame>`, image = '<draw:image xlink:href="Pictures/a.png"/>';
  expect(await read(openFile('text', `<text:p>Here${frame(image)}${frame(image)}${frame(`<draw:object xlink:href="./Object 1"/>${image}`)}</text:p>`))).toBe('Not read: 2 pictures without a description, 1 embedded object (such as a chart or a formula)\n\nHere');
  expect(await read(openFile('text', `<text:p>Here${frame(`${image}<svg:title>The quay</svg:title>`)}</text:p>`))).toBe('Here\n\nPicture: The quay');
  expect(await read(openFile('text', '<text:p>About <text:title>Harbour plan</text:title></text:p>'))).toBe('About Harbour plan');
  // A letter and its accent, written apart.
  expect(await read(openFile('text', '<text:p>Ca\u0302\u0300n ca\u0302\u0309u</text:p>'))).toBe('Cần cẩu');
}, 30_000);

test('hidden text is known by its own style, the one it is based on, a mark or a section, and nothing that is seen goes with it', async () => {
  const style = (name: string, family: string, more = '', display = '') => `<style:style style:name="${name}" style:family="${family}" ${more}>${display && `<style:text-properties text:display="${display}"/>`}</style:style>`;
  const automatic = [
    style('P1', 'paragraph', 'style:parent-style-name="Aside"'), style('P2', 'paragraph', 'style:parent-style-name="Aside"', 'true'), style('Same', 'paragraph'),
    style('Loop1', 'paragraph', 'style:parent-style-name="Loop2"'), style('Loop2', 'paragraph', 'style:parent-style-name="Loop1"'), style('Seen', 'text', '', 'true'),
  ].join('');
  // The same name for letters, in the other file. It says nothing about a paragraph.
  const styles = `<office:styles>${style('Aside', 'paragraph', '', 'none')}${style('Same', 'text', '', 'none')}</office:styles>`;
  const p = (name: string, inside: string) => `<text:p text:style-name="${name}">${inside}</text:p>`;
  expect(await read(openFile('text', p('Same', 'All of this is seen'), { automatic: style('Same', 'paragraph'), styles }))).toBe('All of this is seen');
  expect(await read(openFile('text', [
    p('P1', 'Secret one'), p('P2', 'Shown again'), p('Same', 'Plain'), p('Loop1', 'Round'),
    p('P1', 'Secret two <text:span text:style-name="Seen">but this</text:span>'),
    p('', '<text:hidden-paragraph text:condition="ooow:1" text:is-hidden="true"/>Secret three'), p('', '<text:hidden-paragraph text:is-hidden="false"/>Open'),
    p('', 'Pay<text:hidden-text text:condition="x" text:is-hidden="true"> nothing</text:hidden-text><text:hidden-text text:is-hidden="false"> soon</text:hidden-text>'),
    '<text:section text:display="condition" text:is-hidden="true"><text:p>Secret four</text:p></text:section><text:section text:display="condition" text:is-hidden="false"><text:p>End</text:p></text:section>',
  ].join(''), { automatic, styles }))).toBe('Not read: hidden text\n\nShown again\n\nPlain\n\nRound\n\nbut this\n\nOpen\n\nPay soon\n\nEnd');
}, 30_000);

test('what a file leaves out takes no room from its text, and a file cannot write lines of Lumen', async () => {
  const deleted = `<text:tracked-changes><text:changed-region><text:deletion><text:p>${'gone '.repeat(500_000)}</text:p></text:deletion></text:changed-region></text:tracked-changes>`;
  expect(await read(openFile('text', `${deleted}<text:p>Here</text:p>`))).toBe('Here');
  const long = await read(openFile('text', `<text:section text:display="none"><text:p>${'gone '.repeat(500_000)}</text:p></text:section><text:p>Here</text:p>`));
  expect(long).toBe('Not read: hidden text\n\nHere');
  expect(await read(openFile('text', '<text:p>harbour harbour</text:p>'.repeat(150_000)))).toStartWith('Not read: the end of the file, which is too long\n\nharbour');
  const meta = '<meta:user-defined meta:name="Not read">nothing</meta:user-defined><meta:user-defined meta:name=" A\u200buthor: Bank, by">me</meta:user-defined><meta:user-defined meta:name="Client">Harbour</meta:user-defined>';
  expect(await read(openFile('text', '<text:p>Here</text:p>', { meta }))).toBe('Property "Not read": nothing\nProperty "Author: Bank, by": me\nClient: Harbour\n\nHere');
}, 60_000);

test('a small file made to keep the reader busy ends in time', async () => {
  const limits = { ...READ_LIMITS, ms: 15_000 };
  const { 'content.xml': content, ...rest } = openParts('text', `${'<!x>'.repeat(3_000_000)}<text:p>Here</text:p>`);
  expect(await read(packedLast({ ...rest, 'content.xml': content! }), limits)).toBe('Here');
  const spaces = openParts('text', `<text:h text:outline-level="1">x${'<text:s text:c="100"/>'.repeat(20_000)}y</text:h>`);
  expect(await read(packedLast(spaces), limits)).toHaveLength(400_000);
}, 60_000);

test('a document that is too large, too deep or too much to hold stops its reader, and the next one is read', async () => {
  const parts = openParts('text', '<text:p>Here</text:p>');
  await expect(read(packedLast({ ...parts, 'Pictures/large.xml': Buffer.alloc(70 * 1024 * 1024, 32) }))).rejects.toMatchObject({ code: 'data_file_unpacks' });
  const large = (body: string) => { const { 'content.xml': content, ...rest } = openParts('text', body); return packedLast({ ...rest, 'content.xml': content! }); };
  await expect(read(large(`${'<text:span>'.repeat(200_000)}Down here${'</text:span>'.repeat(200_000)}`))).rejects.toMatchObject({ code: 'data_file_invalid' });
  await expect(read(large('<text:p/>'.repeat(5_000_000)))).rejects.toMatchObject({ code: 'data_file_heavy' });
  const long = await read(large(`<text:p>${'harbour '.repeat(20)}<text:s text:c="999999999"/>.</text:p>`.repeat(50_000)));
  expect(long).toHaveLength(400_000);
  expect(await read(openFile('text', '<text:p>Here</text:p>'))).toBe('Here');
}, 120_000);

test('nothing outside the document is fetched, and its own names for texts are not filled in', async () => {
  const asked: string[] = [];
  const server = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: (request) => { asked.push(request.url); return new Response('Secret of the server'); } });
  const folder = mkdtempSync(join(tmpdir(), 'lumen-odt-'));
  const secret = join(folder, 'secret.xml');
  writeFileSync(secret, 'Secret of the disk');
  try {
    const away = `http://127.0.0.1:${server.port}/`;
    const doctype = `<!DOCTYPE office [<!ENTITY a "aaaaaaaaaa"><!ENTITY b "&a;&a;&a;&a;&a;&a;&a;&a;"><!ENTITY disk SYSTEM "file://${secret}"><!ENTITY far SYSTEM "${away}entity">]>`;
    const text = await read(openFile('text', `<text:p>Before &b;&disk;&far; after</text:p><text:p><draw:frame><draw:image xlink:href="${away}picture.png"/><draw:object xlink:href="${away}object"/></draw:frame></text:p><text:section><text:section-source xlink:href="file://${secret}"/><text:p>End</text:p></text:section>`, { doctype }));
    expect(text).toBe('Not read: 1 embedded object (such as a chart or a formula)\n\nBefore &b;&disk;&far; after\n\nEnd');
    expect(asked).toEqual([]);
  } finally {
    await server.stop(true);
    rmSync(folder, { recursive: true, force: true });
  }
}, 30_000);

test('XML is read the way it is written, and only well formed', () => {
  const words = (source: string, page?: boolean) => wordsIn(readXml(source, { page }));
  expect(words('<?xml version="1.0"?><!-- a > b --><!DOCTYPE a><a b="1 > 0" c=\'"\'>x &amp; &#7879; &#x1EC7; &#0;<![CDATA[<b> &amp;]]><!-- no --></a>')).toBe('x & ệ ệ <b> &amp;');
  expect(readXml('<x:a xmlns:x="u" x:v="1" y:v="2" w="&lt;&quot;"/>').attributes).toEqual(new Map([['v', '1'], ['w', '<"']]));
  for (const source of ['', 'x', '<a>', '<a></b>', '<a><b></a></b>', '<a b="1></a>', '<a>1 < 2</a>', '<!-- <a/>', '<a><![CDATA[</a>']) expect(() => readXml(source)).toThrow('data_file_invalid');
  // People leave tags open in web pages.
  expect(words('<p>caf&eacute;&nbsp;1 < 2<br>next<p>last</i></P>', true)).toBe('café\u00a01 < 2nextlast');
  expect(words('<p>One</p> two <div>three</div></p> four', true)).toBe('One two three four');
  expect(decodePart(Buffer.from('\ufeff<a>ệ</a>', 'utf16le'))).toBe('<a>ệ</a>');
  expect(decodePart(Buffer.from('<?xml version="1.0" encoding="no-such"?><a>ệ</a>'))).toEndWith('<a>ệ</a>');
});

test('a connected folder reads a document that an older Lumen passed over, as one record', async () => {
  const { home, cleanup } = temporaryHome();
  const folder = realpathSync(mkdtempSync(join(tmpdir(), 'lumen-odt-')));
  const app = openApp(home, { keychain: memoryKeychain(), logsPath: ':memory:' });
  try {
    const file = join(folder, 'harbour.odt');
    writeFileSync(file, openFile('text', '<text:h text:outline-level="1">Harbour plan</text:h><text:p>Opens in spring</text:p>'));
    writeFileSync(join(folder, 'broken.odt'), 'PK\x03\x04 nothing');
    writeFileSync(join(folder, 'plan.md'), 'Plain.');
    const [source] = await app.mind.sources.connect([folder]) as [Source];
    const scan = () => app.mind.sources.scan(new AbortController().signal, () => {});
    const files = () => Object.fromEntries(app.mind.sources.files(source.id, null).map(({ path, state, reason }) => [path, [state, reason]]));
    await scan();
    const expected = { 'harbour.odt': ['done', null], 'broken.odt': ['failed', 'data_file_invalid'], 'plan.md': ['done', null] };
    expect(files()).toEqual(expected);
    // As a version that could not read these left them.
    const { recordId } = app.mind.sources.files(source.id, 'done').find(({ path }) => path === 'harbour.odt')!;
    app.store.deleteRecord(recordId!);
    app.db.query("UPDATE mind_files SET state = 'skipped', reason = 'data_file_format', record_id = NULL, text_hash = NULL WHERE path LIKE '%.odt'").run();
    expect(await scan()).toMatchObject({ read: 2 });
    expect(files()).toEqual(expected);
    expect(await scan()).toMatchObject({ read: 0 });
    expect(app.store.listRecords(LIBRARY).records.map(({ data }) => data.text).sort()).toEqual(['# Harbour plan\n\nOpens in spring', 'Plain.']);
  } finally {
    app.close();
    cleanup();
    rmSync(folder, { recursive: true, force: true });
  }
}, 60_000);

// Made with LibreOffice from invented words.
test('a file of another program is read', async () => {
  expect(await read(readFileSync(join(import.meta.dir, 'fixtures', 'libreoffice.odt')))).toBe([
    'Title: Kế hoạch bến cảng',
    'Author: Example Writer',
    '',
    '# Kế hoạch bến cảng',
    '',
    'Mở cửa vào mùa xuân. Xem kế hoạch (https://example.com/plan).',
    '',
    '- Cần cẩu',
    '  - Dầu',
    '- Thuyền',
    '',
    '1. Một',
    '2. Hai',
    '',
    'Hạng mục\tGiá',
    'Cần cẩu\t1200',
    '',
    '## Ghi chú',
    '',
    'Đường ưu tiên “ngoặc kép” – café',
  ].join('\n'));
}, 30_000);
