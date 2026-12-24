import { expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openApp } from '../src/app';
import { RTF } from '../src/data/office-types';
import { extractDocument, READ_LIMITS } from '../src/data/text-extract';
import { LIBRARY, type Source } from '../src/mind/types';
import { memoryKeychain, temporaryHome } from './helpers';

const read = async (text: string | Buffer, limits = READ_LIMITS) => (await extractDocument(typeof text === 'string' ? Buffer.from(text, 'latin1') : text, RTF, undefined, limits)).text;
const FONTS = String.raw`{\fonttbl{\f0\froman\fcharset0 Times New Roman{\*\falt Times};}{\f1\fnil\fcharset2 Symbol;}{\f2\fnil\fcharset163 Arial;}{\f3\fnil\fcharset0 .VnTime;}{\f4\fnil\fcharset0 .VnTimeH;}{\f5\fnil\fcharset0 VNI-Times;}{\f6\fnil\fcharset128 MS Mincho;}{\f7\fnil\fcharset204 Arial Cyr;}{\f8\fnil\cpg437 Terminal;}}`;
const file = (body: string, head = '') => `{\\rtf1\\ansi\\ansicpg1252\\deff0${FONTS}${head}${body}}`;
/** Bytes as a program writes them that keeps to plain letters. */
const bytes = (text: string) => [...text].map((letter) => letter.charCodeAt(0) > 127 ? `\\'${letter.charCodeAt(0).toString(16)}` : letter).join('');

test('a document is read with its headings, lists, tables, links, notes and comments', async () => {
  const head = String.raw`{\colortbl;\red0\green0\blue0;}{\stylesheet{\ql Normal;}{\s1\outlinelevel0 \'dcberschrift 1;}{\s2 heading 2;}{\*\cs10 Default;}}
{\*\generator Some Program;}{\info{\title Harbour plan}{\author Mai}{\operator An}{\keywords quay}{\creatim\yr2026\mo11\dy2\hr10\min5}{\nofpages2}}{\*\userprops {\propname Client}\proptype30{\staticval Harbour & Sons}}`;
  const text = await read(file(String.raw`{\header\pard Harbour office\par}{\footer\pard {\field{\*\fldinst PAGE}{\fldrslt 1}}\par}
\pard\s1 Quay {\b repairs}\par
\pard\plain Opens in \ldblquote spring\rdblquote ,\line see {\field{\*\fldinst{HYPERLINK "https://example.com/quay"}}{\fldrslt{\ul the page}}} and {\field{\*\fldinst{HYPERLINK \\l "a"}}{\fldrslt below}}.{\super\chftn}{\footnote\pard\chftn  If the ice is gone.\par} {\v Hidden}{\deleted Gone}Then{\*\atnid M}{\*\atnauthor Mai}\chatn{\*\annotation{\*\atndate 1743462920}\pard Sure?\par} go.\par
\pard\s2 Steps\par
\pard{\listtext\f1\'b7\tab}\ls1\ilvl0 Survey\par{\listtext\f1\'b7\tab}\ls1\ilvl1 Divers\par
\pard{\pntext 1.\tab}Build\par{\pntext 2.\tab}Open\par
\trowd\cellx1\cellx2\pard\intbl Item\cell Price\cell\row
\pard\intbl Crane\par and hook\cell 1200\cell\cell\row
\pard{\*\shppict{\pict{\*\picprop{\sp{\sn wzDescription}{\sv The old crane}}}\pngblip 89504e47}}{\nonshppict{\pict 0102}}\par
{\shp{\*\shpinst{\sp{\sn shapeType}{\sv 202}}{\shptxt\pard In a box\par}}{\shprslt{\*\do{\dptxbxtext\pard In a box\par}}}}\par
{\object{\*\objdata 0105}{\result Table of the year}}\par`, head));
  expect(text).toBe([
    'Title: Harbour plan', 'Keywords: quay', 'Author: Mai', 'Changed by: An', 'Created: 2026-11-02', 'Not read: hidden text, 1 embedded object (such as a chart or a formula)', 'Client: Harbour & Sons', '',
    '# Quay repairs', '', 'Opens in “spring”,\nsee the page (https://example.com/quay) and below.[1] Then go.', '', '[1] If the ice is gone.', '', 'Comment (Mai, 2026-11-04): Sure?', '',
    '## Steps', '', '- Survey\n  - Divers\n1. Build\n2. Open', '', 'Item\tPrice\nCrane and hook\t1200', '',
    'Picture: The old crane', '', 'In a box', '', 'Table of the year', '', 'Page header: Harbour office',
  ].join('\n'));
}, 30_000);

test('Vietnamese is right in every way it was written', async () => {
  const words = 'Cộng hòa xã hội chủ nghĩa Việt Nam';
  const unicode = [...words].map((letter) => letter.charCodeAt(0) > 127 ? `\\u${letter.charCodeAt(0)}?` : letter).join('');
  for (const body of [
    unicode, `\\uc0 ${unicode.replaceAll('?', ' ')}`, `\\uc2 ${unicode.replaceAll('?', "\\'3f?")}`,
    // Windows 1258: a letter, and its accent after it.
    `\\f2 ${bytes('C\xf4\xf2ng ho\xcca xa\xde h\xf4\xf2i chu\xd2 nghi\xdea Vi\xea\xf2t Nam')}`,
    `\\f3 ${bytes('C\xe9ng h\xdfa x\xb7 h\xe9i ch\xf1 ngh\xdca Vi\xd6t Nam')}`,
    `\\f5 ${bytes('Co\xe4ng ho\xf8a xa\xf5 ho\xe4i chu\xfb ngh\xf3a Vie\xe4t Nam')}`,
    // The same without escapes, as old programs wrote it.
    '\\f3 C\xe9ng h\xdfa x\xb7 h\xe9i ch\xf1 ngh\xdca Vi\xd6t Nam',
  ]) expect(await read(file(`${body}\\par`))).toBe(words);
  expect(await read(file(`\\f4 ${bytes('\xa7\xad\xeang ph\xe8')}\\par\\f5 ${bytes('\xd1\xd6\xd4\xd8NG PHO\xc1')}, ${bytes('\xf1\xf6\xf4\xf8ng, r\xf6\xf4\xefu')}\\par`))).toBe('ĐƯỜNG PHỐ\n\nĐƯỜNG PHỐ, đường, rượu');
  // The words about the file are in its own letters, also when its text has an old font.
  expect(await read(`{\\rtf1\\ansi\\ansicpg1258\\deff3${FONTS}{\\info{\\title ${bytes('Vi\xea\xf2t')}}}${bytes('Vi\xd6t')}\\par}`)).toBe('Title: Việt\n\nViệt');
}, 90_000);

test('other old character sets are read by the font, the file or the system they come from', async () => {
  expect(await read(file(String.raw`\f6 \'93\'fa\'96\'7b\'83A\f7 , \'cc\'e8\'f0\f8 , \'81\'e1\f0 , \'e9\'80 \u-10179?\u-8704?\~\_\emdash\par`))).toBe('日本ア, Мир, üß, é€ 😀 -—');
  expect(await read(String.raw`{\rtf1\ansi\ansicpg1251{\fonttbl{\f0 Arial;}}\f0\'cc\'e8\'f0\par}`)).toBe('Мир');
  expect(await read(String.raw`{\rtf1\mac{\fonttbl{\f0 Geneva;}}\f0 caf\'8e\par}`)).toBe('café');
  expect(await read(String.raw`{\rtf1{\upr{old}{\*\ud{\u7879?}}}\par}`)).toBe('ệ');
}, 30_000);

test('a file without words gives no text, one cut off is read as far as it goes, and something else is refused', async () => {
  expect(await read(file(String.raw`{\info{\title Empty}}\pard\par`))).toBe('');
  expect(await read(`${file('Here\\par and {\\b there').slice(0, -1)}`)).toBe('Not read: the end of the file, which is missing\n\nHere\n\nand there');
  expect(await read(file('Pay {\\v nothing }on Monday\\par'))).toBe('Not read: hidden text\n\nPay on Monday');
  // What was deleted ends with the marks of its letters, and text that was moved stands only where it is now.
  expect(await read(file('{\\deleted Gone\\plain  Here}{\\mvf Moved} and {\\mvt moved}\\par'))).toBe('Here and moved');
  expect(await read(file('Here\\par', '{\\*\\userprops {\\propname Not read}\\proptype30{\\staticval nothing}}'))).toBe('Property "Not read": nothing\n\nHere');
  // The first picture says what is on it at its shape, the second nowhere. The formula has a copy as a picture that is no other one.
  expect(await read(file('Here{\\shp{\\*\\shpinst{\\sp{\\sn wzDescription}{\\sv A crane}}{\\sp{\\sn pib}{\\sv {\\pict 01}}}}}{\\pict 02}{\\mmath{\\*\\moMath x}}\\par'))).toBe('Not read: formulas, 1 picture without a description\n\nHere\n\nPicture: A crane');
  expect(await read(`${file('Here')}}}} and nothing behind`)).toBe('Here');
  expect(await read(file('\\bin5 }}}}}Here\\constructor\\toString0 \\\'zz'))).toStartWith('Here');
  for (const other of ['not rtf', '<p>{\\rtf1 no}</p>', '', '{\\rtf1'.repeat(6_000)]) await expect(read(other || ' ')).rejects.toMatchObject({ code: 'data_file_invalid' });
}, 60_000);

test('a file made to be too much ends in time, and nothing it names is opened', async () => {
  const asked: string[] = [];
  const server = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: (request) => { asked.push(request.url); return new Response('Secret of the server'); } });
  try {
    const away = `http://127.0.0.1:${server.port}/`;
    const text = await read(file(`{\\*\\template ${away}t.dot}{\\field{\\*\\fldinst{INCLUDEPICTURE "${away}a.png"}}{\\fldrslt }}{\\field{\\*\\fldinst{INCLUDETEXT "/etc/passwd"}}{\\fldrslt Kept}}{\\object\\objautlink{\\*\\objdata 01}{\\result }}\\par`));
    expect(text).toBe('Not read: 1 embedded object (such as a chart or a formula)\n\nKept');
    expect(asked).toEqual([]);
  } finally { await server.stop(true); }
  const limits = { ...READ_LIMITS, ms: 30_000 };
  expect(await read(file(`${'{}'.repeat(4_000_000)}Here\\par`), limits)).toBe('Here');
  expect(await read(file(`{\\pict ${'0123456789abcdef\n'.repeat(700_000)}}Here\\par`), limits)).toBe('Not read: 1 picture without a description\n\nHere');
  expect((await read(file('harbour\\par '.repeat(1_000_000)), limits)).length).toBe(400_000);
  // Small ones that would cost a minute each: accents after one letter, a name in a million pieces, and links in one paragraph.
  const quick = { ...READ_LIMITS, ms: 15_000 };
  expect((await read(file(`\\f2 a${'\xcc'.repeat(800_000)}\\par`), quick)).length).toBeLessThan(10);
  expect(await read(`{\\rtf1{\\fonttbl{\\f0 ${'a\n'.repeat(2_000_000)};}}Here\\par}`, quick)).toBe('Here');
  expect((await read(file(`${'{\\field{\\*\\fldinst{HYPERLINK "http://a.example"}}{\\fldrslt b}}'.repeat(200_000)}\\par`), quick)).length).toBeGreaterThan(200_000);
}, 180_000);

test('a connected folder reads an RTF file that an older Lumen passed over', async () => {
  const { home, cleanup } = temporaryHome();
  const folder = realpathSync(mkdtempSync(join(tmpdir(), 'lumen-rtf-')));
  const app = openApp(home, { keychain: memoryKeychain(), logsPath: ':memory:' });
  try {
    writeFileSync(join(folder, 'harbour.rtf'), file('Harbour plan\\par'));
    const [source] = await app.mind.sources.connect([folder]) as [Source];
    const scan = () => app.mind.sources.scan(new AbortController().signal, () => {});
    await scan();
    app.store.deleteRecord(app.mind.sources.files(source.id, 'done')[0]!.recordId!);
    app.db.query("UPDATE mind_files SET state = 'skipped', reason = 'data_file_format', record_id = NULL, text_hash = NULL").run();
    expect(await scan()).toMatchObject({ read: 1 });
    expect(app.store.listRecords(LIBRARY).records.map(({ data }) => [data.title, data.text])).toEqual([['harbour', 'Harbour plan']]);
  } finally {
    app.close();
    cleanup();
    rmSync(folder, { recursive: true, force: true });
  }
}, 60_000);

// Made with LibreOffice from invented words.
test('a file of another program is read', async () => {
  expect(await read(readFileSync(join(import.meta.dir, 'fixtures', 'libreoffice.rtf')))).toBe([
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
