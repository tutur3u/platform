import { afterEach, expect, spyOn, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Workbook } from 'exceljs';
import { openApp } from '../src/app';
import type { OfficeFile, WordFile } from '../src/chat-files/office-types';
import { DOCX, EPUB, ODP, ODS, ODT, RTF, XLSX } from '../src/data/office-types';
import { extractDocument, readApart } from '../src/data/text-extract';
import { dispatch } from '../src/server/router';
import { type TablePreview, TABLE_LIMITS } from '../src/previews/table-types';
import { numberText, numberWriter } from '../src/ui/lib/sheet-format';
import { cellWriter } from '../src/ui/lib/table-order';
import { datedWorkbook, drawing, heading, item, row, says, wordFile, workbook, zip } from './office-files';
import { png } from './picture-files';
import { memoryKeychain, temporaryHome } from './helpers';

const after: (() => unknown)[] = [];
afterEach(async () => { while (after.length) await after.pop()!(); });
const word = (bytes: Buffer) => readApart<WordFile>(bytes, 'view:word');
const sheet = (bytes: Buffer) => readApart<TablePreview>(bytes, 'table:xlsx');
/** The cells of the first sheet as a person reads them. */
const read = ({ sheets: [first] }: TablePreview, language = 'en') => { const write = cellWriter(first!.looks, language, (formula) => `${formula} ?`); return first!.rows.map((row) => row.map((cell) => write(cell, false))); };
const bytesOf = async (book: Workbook) => Buffer.from(await book.xlsx.writeBuffer());

test('a Word file is read as headings, lists, tables, pictures and links that lead nowhere', async () => {
  const picture = png(1_600, 800);
  const file = await word(wordFile([
    heading('Oven offer'), says('Two years', '', '<w:b/><w:i/>'), item('One'), item('Deep', 1), item('Two'), says('Between'), item('Again'),
    `<w:tbl>${row(['Item', 'Price'], true)}${row(['Tray', '35'])}</w:tbl>`, drawing('p1', 'embed', 'The oven'), drawing('p1'),
    '<w:p><w:hyperlink r:id="l1"><w:r><w:t>Press here</w:t></w:r></w:hyperlink></w:p>',
  ].join(''), [['p1', 'image', 'media/a.png'], ['l1', 'hyperlink', 'javascript:alert(1)', true]], { 'word/media/a.png': picture }));
  expect(file).toMatchObject({ kind: 'word', cut: false, notes: [], blocks: [
    { kind: 'text', level: 1, parts: ['Oven offer'] }, { parts: [{ t: 'Two years', as: ['b', 'i'] }] },
    { item: { depth: 0, mark: '1.' } }, { item: { depth: 1 } }, { item: { depth: 0, mark: '2.' } }, { parts: ['Between'] }, { item: { depth: 0, mark: '3.' } },
    { kind: 'table', rows: [{ head: true, cells: [{ blocks: [{ parts: ['Item'] }] }, {}] }, { cells: [{}, { blocks: [{ parts: ['35'] }] }] }] },
    { parts: [{ picture: 0, alt: 'The oven' }] }, { parts: [{ picture: 0 }] }, { parts: [{ t: 'Press here', as: ['a'] }] },
  ] });
  // The same picture twice is there once, small, and with its size.
  expect(file.pictures).toHaveLength(1);
  expect(file.pictures[0]).toMatchObject({ width: 1_000, height: 500, src: expect.stringMatching(/^data:image\/(png|jpeg);base64,/) });
  expect(JSON.stringify(file)).not.toContain('javascript');
});

test('nothing outside a Word file is opened, and markup in it stays text', async () => {
  const hits: string[] = [];
  const trap = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: ({ url }) => { hits.push(url); return new Response(png(4, 4)); } });
  after.push(() => trap.stop(true));
  const file = await word(wordFile([
    drawing('web', 'link'), drawing('disk', 'link'), drawing('up'), drawing('gone'), drawing('svg'), drawing('huge'), says('&lt;img src=x onerror=alert(1)&gt;'),
  ].join(''), [
    ['web', 'image', `${trap.url.href}a.png`, true], ['disk', 'image', 'file:///etc/hosts', true], ['up', 'image', '../../../../etc/hosts'], ['gone', 'image', 'media/none.png'],
    ['svg', 'image', 'media/a.svg'], ['huge', 'image', 'media/huge.png'],
  ], { 'word/media/a.svg': '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>', 'word/media/huge.png': png(100_000, 100_000) }));
  expect(file.blocks.map((block) => block.kind === 'text' && block.parts[0])).toEqual([
    { missing: 'outside' }, { missing: 'outside' }, { missing: 'kind' }, { missing: 'kind' }, { missing: 'kind' }, { missing: 'kind' }, '<img src=x onerror=alert(1)>',
  ]);
  expect(file.pictures).toEqual([]);
  expect(hits).toEqual([]);
});

test('a Word file that is broken, endless or folded into itself ends in words, not in a hang', async () => {
  const deep = (n: number): string => `<w:tbl>${row([n ? `${deep(n - 1)}${says('x')}` : 'last'])}</w:tbl>`;
  const nested = await word(wordFile(`${deep(12)}${says('After')}`));
  expect(nested.cut).toBe(true);
  expect(nested.blocks.at(-1)).toMatchObject({ parts: ['After'] });
  const wide = await word(wordFile(`<w:tbl><w:tr><w:tc><w:tcPr><w:gridSpan w:val="999999999"/></w:tcPr>${says('a')}</w:tc></w:tr></w:tbl>`));
  expect(wide.blocks[0]).toMatchObject({ rows: [{ cells: [{ across: 100 }] }] });
  const long = await word(wordFile(says('word '.repeat(20)).repeat(9_000)));
  expect(long.cut).toBe(true);
  // Also when nothing follows the text that is too long.
  expect((await word(wordFile(says('x'.repeat(400_001))))).cut).toBe(true);
  expect(long.blocks.length).toBeLessThanOrEqual(8_000);
  for (const bytes of [Buffer.from('PK\x03\x04 broken'), zip({ 'a.txt': 'no document' }), wordFile('<w:p><w:r>')]) {
    await expect(word(bytes)).rejects.toMatchObject({ code: 'data_file_invalid' });
  }
}, 60_000);

test('a list in Word has the numbers that Word shows', async () => {
  const level = (at: number, format: string, text: string, start = 1) => `<w:lvl w:ilvl="${at}"><w:start w:val="${start}"/><w:numFmt w:val="${format}"/><w:lvlText w:val="${text}"/></w:lvl>`;
  const numbering = `<w:numbering xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
    <w:abstractNum w:abstractNumId="0">${level(0, 'decimal', '%1.')}${level(1, 'lowerLetter', '%1 (%2)')}${level(2, 'upperRoman', '%3)')}</w:abstractNum>
    <w:abstractNum w:abstractNumId="1">${level(0, 'decimalZero', 'Clause %1', 9)}</w:abstractNum>
    <w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num><w:num w:numId="2"><w:abstractNumId w:val="0"/></w:num>
    <w:num w:numId="3"><w:abstractNumId w:val="0"/><w:lvlOverride w:ilvl="0"><w:startOverride w:val="1"/></w:lvlOverride></w:num><w:num w:numId="4"><w:abstractNumId w:val="1"/></w:num></w:numbering>`;
  const at = (list: number, depth = 0) => says('x', `<w:numPr><w:ilvl w:val="${depth}"/><w:numId w:val="${list}"/></w:numPr>`);
  const file = await word(wordFile([
    at(1), says('Between'), at(1), at(1, 1), at(1, 1), at(1, 2), at(1), at(1, 1),
    // Another list right below it, one that goes on with the first, and one that starts anew.
    at(4), at(4), at(2), at(3), at(3), at(3, 2),
  ].join(''), [], { 'word/numbering.xml': numbering }));
  expect(file.blocks.flatMap((block) => block.kind === 'text' && block.item ? [block.item.mark] : [])).toEqual([
    '1.', '2.', '2 (a)', '2 (b)', 'I)', '3.', '3 (a)', 'Clause 09', 'Clause 10', '4.', '1.', '2.', 'I)',
  ]);
});

const LISTS = '<w:numbering xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" xmlns:w14="http://schemas.microsoft.com/office/word/2010/wordml">';
const level = (at: number, text: string, format = 'decimal', more = '', start = 1) => `<w:lvl w:ilvl="${at}"><w:start w:val="${start}"/><w:numFmt w:val="${format}"/>${more}<w:lvlText w:val="${text}"/></w:lvl>`;
const base = (id: number, ...levels: string[]) => `<w:abstractNum w:abstractNumId="${id}">${levels.join('')}</w:abstractNum>`;
const list = (id: number, of = id, more = '') => `<w:num w:numId="${id}"><w:abstractNumId w:val="${of}"/>${more}</w:num>`;
/** An item, of an empty paragraph when it has no words. */
const at = (list: number, depth = 0, words = 'x', mark = '') => says(words, `<w:numPr><w:ilvl w:val="${depth}"/><w:numId w:val="${list}"/></w:numPr>${mark && `<w:rPr>${mark}</w:rPr>`}`);
/** The number of every item of a file, null for a dot, and whether the preview says that some are missing. */
async function numbers(body: string[], lists: string, styles = '') {
  const file = await word(wordFile(body.join(''), [], {
    'word/numbering.xml': `${LISTS}${lists}</w:numbering>`,
    ...(styles ? { 'word/styles.xml': `<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">${styles}</w:styles>` } : {}),
  }));
  const marks = (blocks: WordFile['blocks']): (string | null)[] => blocks.flatMap((block) => block.kind === 'table' ? block.rows.flatMap(({ cells }) => cells.flatMap(({ blocks }) => marks(blocks))) : block.item ? [block.item.mark ?? null] : []);
  return [marks(file.blocks), file.unsure === true];
}

test('empty items, dots above an item, clauses and styles are counted as Word counts them', async () => {
  expect(await numbers([at(1), at(1, 0, ''), at(1)], base(1, level(0, '%1.')) + list(1))).toEqual([['1.', '2.', '3.'], false]);
  // The dot above begins the numbers below it anew.
  expect(await numbers([at(1), at(1, 1), at(1, 1), at(1), at(1, 1)], base(1, level(0, 'o', 'bullet'), level(1, '%2)')) + list(1))).toEqual([[null, '1)', '2)', null, '1)'], false]);
  // Every number of a clause as 1, 2, 3, whatever the levels above it use. A level that never begins anew goes on.
  expect(await numbers([at(1), at(1, 1), at(1, 2), at(1), at(1, 1), at(1, 2)], base(1, level(0, 'Article %1', 'upperRoman'), level(1, '%1.%2', 'decimal', '<w:isLgl/>'), level(2, '(%3)', 'lowerLetter', '<w:lvlRestart w:val="0"/>')) + list(1)))
    .toEqual([['Article I', '1.1', '(a)', 'Article II', '2.1', '(b)'], false]);
  // The whole level is another one here, and the list starts at 5.
  expect(await numbers([at(1), at(1)], base(1, level(0, '%1.')) + list(1, 1, `<w:lvlOverride w:ilvl="0">${level(0, '%1)', 'upperLetter', '', 5)}</w:lvlOverride>`))).toEqual([['E)', 'F)'], false]);
  const styled = (style: string, more = '') => says('x', `<w:pStyle w:val="${style}"/>${more}`);
  const styles = `<w:style w:type="paragraph" w:styleId="A"><w:pPr><w:numPr><w:numId w:val="1"/></w:numPr></w:pPr></w:style><w:style w:type="paragraph" w:styleId="B"><w:pPr><w:numPr><w:ilvl w:val="1"/><w:numId w:val="1"/></w:numPr></w:pPr></w:style><w:style w:type="paragraph" w:styleId="C"><w:basedOn w:val="B"/></w:style>`;
  const linked = base(1, level(0, '%1', 'decimal', '<w:pStyle w:val="A"/>'), level(1, '%1.%2', 'decimal', '<w:pStyle w:val="B"/>')) + list(1);
  expect(await numbers([styled('A'), styled('B'), styled('C'), styled('A', '<w:numPr><w:numId w:val="0"/></w:numPr>'), styled('A')], linked, styles)).toEqual([['1', '1.1', '1.2', '2'], false]);
  // A style that names only its level has the list of the one below it, whether the level names the style or not.
  const style = (id: string, numbering: string, below = '') => `<w:style w:type="paragraph" w:styleId="${id}">${below && `<w:basedOn w:val="${below}"/>`}<w:pPr><w:numPr>${numbering}</w:numPr></w:pPr></w:style>`;
  const [to, down] = [(id: number) => `<w:numId w:val="${id}"/>`, (depth: number) => `<w:ilvl w:val="${depth}"/>`];
  const three = [level(0, '%1.'), level(1, '%1.%2'), level(2, '(%3)', 'lowerLetter')];
  const named = [level(0, '%1.', 'decimal', '<w:pStyle w:val="A"/>'), level(1, '%1.%2', 'decimal', '<w:pStyle w:val="B"/>'), level(2, '(%3)', 'lowerLetter', '<w:pStyle w:val="C"/>')];
  for (const levels of [three, named, [named[0]!, three[1]!, three[2]!]]) {
    expect(await numbers(['A', 'B', 'B', 'C', 'A', 'B'].map((id) => styled(id)), base(1, ...levels) + list(1), style('A', to(1)) + style('B', down(1), 'A') + style('C', down(2), 'B'))).toEqual([['1.', '1.1', '1.2', '(a)', '2.', '2.1'], false]);
  }
  // Only the list is named, and the style means a deeper level: programs do not agree on it.
  expect(await numbers([styled('A'), styled('B', `<w:numPr>${to(1)}</w:numPr>`), styled('A')], base(1, ...three) + list(1), style('A', to(1)) + style('B', down(1) + to(1)))).toEqual([['1.', '', ''], true]);
  expect(await numbers([at(2), styled('E'), styled('E')], base(1, ...three) + list(1) + list(2, 1), style('B', down(1) + to(1)) + style('E', to(2), 'B'))).toEqual([['1.', '', ''], true]);
  // A list that takes its levels from a style.
  const borrowed = `<w:abstractNum w:abstractNumId="2"><w:numStyleLink w:val="S"/></w:abstractNum>`;
  expect(await numbers([at(2), at(2)], base(1, level(0, '%1/', 'lowerRoman')) + borrowed + list(1) + list(2), '<w:style w:type="numbering" w:styleId="S"><w:pPr><w:numPr><w:numId w:val="1"/></w:numPr></w:pPr></w:style>')).toEqual([['i/', 'ii/'], false]);
}, 60_000);

test('a number that is not certain is left out, with all that follow from it, and the preview says so', async () => {
  const one = base(1, level(0, '%1.')) + list(1);
  // Another kind of number, letters after the 260th, none at all, a level that is not there, one without a start, and signs of a font.
  for (const [lists, body] of [
    [base(1, level(0, '%1', 'ordinal')) + list(1), [at(1)]], [base(1, level(0, '%1', 'upperLetter', '', 261)) + list(1), [at(1)]], [base(1, level(0, '%1', 'lowerRoman', '', 4_000)) + list(1), [at(1)]],
    [base(1, '<w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="decimal"/></w:lvl>') + list(1), [at(1)]], [one, [at(1, 3)]], [base(1, '<w:lvl w:ilvl="0"><w:numFmt w:val="decimal"/><w:lvlText w:val="%1"/></w:lvl>') + list(1), [at(1)]],
    [base(1, level(0, '\uF0B7 %1')) + list(1), [at(1)]],
    [base(1, `<w:lvl w:ilvl="0"><w:start w:val="1"/><mc:AlternateContent><mc:Choice Requires="w14"><w:numFmt w:val="custom" w:format="001, 002"/></mc:Choice><mc:Fallback><w:numFmt w:val="decimal"/></mc:Fallback></mc:AlternateContent><w:lvlText w:val="%1"/></w:lvl>`) + list(1), [at(1)]],
  ] as const) expect(await numbers([...body], lists)).toEqual([[''], true]);
  // "none" has no number in Word either.
  expect(await numbers([at(1)], base(1, level(0, '', 'none')) + list(1))).toEqual([[''], false]);
  // One that is hidden, deleted or in a box: nobody can say whether it counts.
  for (const [mark] of [['<w:vanish/>'], ['<w:moveFrom w:id="1"/>']] as const) expect(await numbers([at(1), at(1, 0, 'x', mark), at(1)], one)).toEqual([['1.', '', ''], true]);
  expect(await numbers([at(1), `<w:tbl><w:tr><w:trPr><w:del w:id="1"/></w:trPr><w:tc>${at(1)}</w:tc></w:tr></w:tbl>`, at(1)], one)).toEqual([['1.', ''], true]);
  // A level above that has no number of its own.
  expect(await numbers([at(1), at(1, 1)], base(1, level(0, '', 'none'), level(1, '%1.%2')) + list(1))).toEqual([['', ''], true]);
  // An item before the first of its upper level.
  const two = base(1, level(0, '%1.'), level(1, '%1.%2')) + list(1);
  expect(await numbers([at(1, 1), at(1), at(1), at(1, 1)], two)).toEqual([['', '', '', ''], true]);
  // A list that changes a level goes on after another one of its family.
  const changed = two + list(2, 1, `<w:lvlOverride w:ilvl="0">${level(0, '%1)')}</w:lvlOverride>`);
  expect(await numbers([at(1), at(2), at(1)], changed)).toEqual([['1.', '', ''], true]);
  // Another list is not touched by any of it.
  expect(await numbers([at(1, 1), at(3), at(3)], two + base(3, level(0, '%1.')) + list(3))).toEqual([['', '1.', '2.'], true]);
}, 60_000);

test('a picture that is named and not there costs a Word file its picture, not its words, and a new line parts two words', async () => {
  const shape = (name: string) => `<w:p><w:r><w:pict xmlns:v="urn:schemas-microsoft-com:vml"><v:${name}><v:imagedata r:id="gone"/></v:${name}></w:pict></w:r></w:p>`;
  const file = wordFile(`${shape('oval')}<w:p><w:r><w:t>One</w:t><w:cr/><w:t>two</w:t><w:ptab/><w:t>three</w:t></w:r></w:p>`);
  expect((await word(file)).blocks).toEqual([{ kind: 'text', parts: ['One\ntwo\tthree'] }]);
  const words = await extractDocument(wordFile(`${shape('oval')}${shape('shape')}${drawing('none')}<w:p><w:r><w:t>One</w:t><w:cr/><w:t>two</w:t></w:r></w:p>`), DOCX);
  expect(words.text.trim()).toBe('One\ntwo');
}, 30_000);

test('what a small file can hand to the page has a limit, whatever it is made of', async () => {
  const drawn = (file: WordFile) => JSON.stringify(file).split(/"blocks"|"picture"|"checked"|"note"|"missing"|"as"/).length;
  const cells = await word(wordFile(`<w:tbl>${`<w:tr>${'<w:tc/>'.repeat(100)}</w:tr>`.repeat(2_500)}</w:tbl>${says('After')}`));
  expect([cells.cut, drawn(cells) < 61_000]).toEqual([true, true]);
  // Few cells that cover many columns and rows.
  const wide = await word(wordFile(`<w:tbl>${`<w:tr>${'<w:tc><w:tcPr><w:gridSpan w:val="100"/></w:tcPr><w:p/></w:tc>'.repeat(20)}</w:tr>`.repeat(200)}</w:tbl>`));
  expect(wide).toMatchObject({ cut: true, blocks: [{ rows: { length: 200, 0: { cells: [{ across: 100 }] } } }] });
  // Cells that reach down make the rows below them wider.
  const deep = await word(wordFile(`<w:tbl>${`<w:tr>${'<w:tc><w:tcPr><w:vMerge/></w:tcPr><w:p/></w:tc>'.repeat(60)}${'<w:tc><w:p/></w:tc>'.repeat(30)}</w:tr>`.repeat(3)}</w:tbl>`));
  expect(deep.cut).toBe(false);
  const many = await word(wordFile(`<w:p>${'<w:r><w:rPr><w:b/></w:rPr><w:t>x</w:t></w:r><w:r><w:t>y</w:t></w:r>'.repeat(22_000)}${'<w:r><w:drawing><wp:inline><a:graphic><a:graphicData><pic:pic><pic:blipFill><a:blip r:embed="p1"/></pic:blipFill></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>'.repeat(20_000)}</w:p>`, [['p1', 'image', 'media/a.png']], { 'word/media/a.png': png(8, 8) }));
  expect([many.cut, drawn(many) < 61_000]).toEqual([true, true]);
  const row130 = await word(wordFile(`<w:tbl>${row(Array(130).fill('x'))}</w:tbl>`));
  expect(row130).toMatchObject({ cut: true, blocks: [{ rows: [{ cells: { length: 100 } }] }] });

  const book = new Workbook();
  const one = book.addWorksheet('Same');
  for (let at = 0; at < 1_000; at += 1) one.addRow(Array(20).fill('z'.repeat(1_300)));
  const file = await sheet(await bytesOf(book));
  expect(file.sheets[0]!.total).toBe(999);
  expect(file.sheets[0]!.rows.length).toBeLessThan(999);
  expect(JSON.stringify(file).length).toBeLessThan(TABLE_LIMITS.letters * 1.05);
}, 60_000);

test('an Excel file gives its values, results of formulas, dates and hidden sheets', async () => {
  const book = new Workbook();
  const one = book.addWorksheet('Prices');
  one.addRow(['Item', 'Price', 'When']);
  one.addRow(['Tray', 35.5, new Date(Date.UTC(2026, 11, 24))]);
  one.getCell('B2').numFmt = '#,##0.00 "EUR"'; one.getCell('C2').numFmt = 'dd/mm/yyyy';
  one.getCell('B5').value = { formula: 'SUM(B2:B4)', result: 35.5 }; one.getCell('C5').value = { formula: 'WEBSERVICE("http://x.test")' } as never;
  one.getCell('A6').value = { text: 'Shop', hyperlink: 'javascript:alert(1)' }; one.getCell('B6').value = { richText: [{ text: 'a' }, { font: { bold: true }, text: 'b' }] };
  one.getCell('C6').value = { error: '#DIV/0!' }; one.getCell('A7').value = true; one.getCell('B7').value = 1.5; one.getCell('B7').numFmt = '[h]:mm';
  book.addWorksheet('Secret', { state: 'veryHidden' }).addRow(['kept']);
  const file = await sheet(await bytesOf(book));
  expect(file).toMatchObject({ kind: 'sheet', more: 0, sheets: [
    { name: 'Prices', at: [2, 5, 6, 7], columns: [{ name: 'Item' }, { name: 'Price' }, { name: 'When' }], looks: [{ format: '#,##0.00 "EUR"' }, { format: '' }] },
    { name: 'Secret', hidden: true },
  ] });
  expect(file.sheets[0]).not.toHaveProperty('hidden');
  expect(JSON.stringify(file.sheets[1])).toContain('kept');
  expect(read(file)).toEqual([['Tray', '35.50 EUR', '2026-12-24'], ['', '35.5', '=WEBSERVICE("http://x.test") ?'], ['Shop', 'ab', '#DIV/0!'], ['TRUE', '36:00', '']]);
  expect(JSON.stringify(file)).not.toContain('javascript');
});

test('an Excel file with too much in it is cut, and one that claims whole sheets is still read', async () => {
  const book = new Workbook();
  const one = book.addWorksheet('Long');
  for (let at = 0; at < 5_100; at += 1) one.addRow([at]);
  one.getCell('GR1').value = 'far away'; one.getCell('B2').value = 'x'.repeat(5_000);
  one.getCell('B3').value = 'y'.repeat(32_767);
  for (let at = 0; at < 32; at += 1) book.addWorksheet(`S${at}`);
  const file = await sheet(await bytesOf(book));
  expect(file).toMatchObject({ more: 3, sheets: { length: 30 } });
  expect(file.sheets[0]).toMatchObject({ total: 5_100, columns: { length: 200 }, rows: { length: 5_100 } });
  // As long as a cell can be in Excel.
  expect([1, 2].map((row) => (file.sheets[0]!.rows[row]![1] as string).length)).toEqual([5_000, 32_767]);
  expect(file.sheets[0]).not.toHaveProperty('cut');
  expect(await sheet(workbook('A1:XFD1048576'))).toMatchObject({ sheets: [{ rows: [[[7, 0]]] }] });
  expect(await sheet(workbook('A1', 1_048_576))).toMatchObject({ sheets: [{ at: [1_048_576], rows: [[[7, 0]]] }] });
}, 60_000);

test('a workbook of another program is shown, with formulas it did not calculate and results of zero', async () => {
  const fixture = async (name: string) => sheet(Buffer.from(await Bun.file(new URL(`fixtures/${name}.xlsx`, import.meta.url)).arrayBuffer()));
  expect((await fixture('openpyxl')).sheets.map(({ name, total, rows }) => [name, total, rows[0]!.slice(0, 2)])).toEqual(['Chart', 'Picture', 'Comment', 'Table', 'Link'].map((name) => [name, 3, [`${name} 1`, [1, 0]]]));
  expect((await fixture('openpyxl-formulas')).sheets[0]!.rows).toEqual([['Tray', [35, 0], { formula: '=B2*2' }], ['Rack', [120, 0], { formula: '=B3*2' }]]);
  const zero = await sheet(workbook('A1:A9', 1, '', '<row r="1"><c r="A1"><f>1-1</f><v>0</v></c><c r="B1" t="b"><f>1&gt;2</f><v>0</v></c><c r="C1" t="str"><f>IF(1,"","x")</f><v></v></c><c r="D1"><v>1</v></c></row>'));
  expect(zero.sheets[0]!.rows).toEqual([[[0, 0], 'FALSE', '', [1, 0]]]);
});

test('numbers are written as the file wants them, and a format never hides one', () => {
  const as = (n: number, f = '', language = 'en') => { const text = numberText(n, f, language); expect(numberWriter(f, language)(n)).toBe(text); return text; };
  expect([as(1234.5, '#,##0.00'), as(1234.5, '#,##0.00', 'vi'), as(0.125, '0.0%'), as(7, '00000'), as(1234.5), as(0.1 + 0.2)]).toEqual(['1,234.50', '1.234,50', '12.5%', '00007', '1234.5', '0.3']);
  expect([as(5, '[$€-407] #,##0.00'), as(5, '"about "0" kg"'), as(1_500_000, '0.0,,"M"'), as(12_345, '0.00E+00')]).toEqual(['€ 5.00', 'about 5 kg', '1.5M', '1.23E+04']);
  expect([as(-5, '0.00;(0.00)'), as(-5, '0.00;[Red]0.00'), as(-5, '#,##0'), as(0, '0;-0;"none"'), as(3, ';;;'), as(3, '@'), as(0.5, '# ?/?')]).toEqual(['(5.00)', '-5.00', '-5', '0', '3', '3', '0.5']);
  const dollars = '_("$"* #,##0.00_);_("$"* \\(#,##0.00\\);_("$"* "-"??_);_(@_)';
  expect([as(0, dollars), as(2, dollars), as(-2, dollars), as(0, '_-* #,##0_-;-* #,##0_-;_-* "-"??_-;_-@_-'), as(0, '0;-0;'), as(0, '#,##0')]).toEqual(['$-', '$2.00', '$(2.00)', '-', '0', '0']);
});

test('a number is written by the section that is meant for it, and one that is not understood stays as it is', () => {
  const as = (n: number, f = '', language = 'en') => { const text = numberText(n, f, language); expect(numberWriter(f, language)(n)).toBe(text); return text; };
  // Barcodes and account numbers keep all their digits, also where the format is not understood.
  expect([as(8_934_850_001_234), as(8_934_850_001_234, 'General'), as(8_934_850_001_234, '000-00'), as(123_456_789_012_345), as(8_934_850_001_234, undefined, 'vi')]).toEqual(['8934850001234', '8934850001234', '8934850001234', '123456789012345', '8934850001234']);
  // Conditions say which section is meant.
  const large = '[>=1000000]0.0,,"M";[>=1000]0.0,"K";0';
  expect([2_500_000, 1_500, 12, -5].map((n) => as(n, large))).toEqual(['2.5M', '1.5K', '12', '-5']);
  expect([as(5, '[<1]0.00'), as(0.5, '[<1]0.00'), as(-5, '[<0]-0.0;0.0'), as(-5, '[<100]0.0;0')]).toEqual(['5', '0.50', '-5.0', '-5.0']);
  // Too small for its unit: "0M" would say that there is nothing.
  expect([as(1_234, '0,,"M"'), as(0, '0,,"M"'), as(1_234_567, '#,##0,.0')]).toEqual(['1234', '0M', '1,234.6']);
  // As Excel rounds, and a minus that belongs to a word is no minus of the number.
  expect([as(1.005, '0.00'), as(0.285, '0%'), as(0.285, '0.0%'), as(1.115, '0.00'), as(-5, '"KD-"0'), as(-5, '"KD-"0;"KD-"0'), as(-5, '"KD-"0;"KD-"(0)')]).toEqual(['1.01', '29%', '28.5%', '1.12', '-KD-5', '-KD-5', 'KD-(5)']);
  expect([as(12_345, '0.00E+00', 'vi'), as(0.00012, '0.0E-00'), as(12_345, '##0.0E+0')]).toEqual(['1,23E+04', '1.2E-04', '12345']);
  // Signs between the digits, words that stand for something, a quote without an end, and one that is too long.
  expect([as(123_456_789, '000-00-0000'), as(5, '0 q'), as(5, '0"kg'), as(5, `0"${'x'.repeat(300)}"`), as(5, '0\\ \\k\\m')]).toEqual(['123456789', '5', '5', '5', '5 km']);
});

test('a day and a number of an Excel file are told apart by the section that is meant', async () => {
  const mixed: Parameters<typeof datedWorkbook>[0] = [[2.5, '[<1]h:mm;0.0'], [0.5, '[<1]h:mm;0.0'], [5, '0;"due "yyyy'], [3.5, `0.0"${'y'.repeat(300)}"`], [60_000 / 86_400_000, 'mm:ss.0'], [-3, 'yyyy-mm-dd'], [1.5, '[h]:mm'], [46_380, 'dddd']];
  expect(read(await sheet(datedWorkbook(mixed)))).toEqual([['2.5'], ['12:00'], ['5'], ['3.5'], ['00:01:00.0'], ['-3'], ['36:00'], ['2026-12-24']]);
  expect((await extractDocument(Buffer.from(datedWorkbook(mixed)), XLSX)).text.split('\n').slice(1)).toEqual(['2.5', '12:00', '5', '3.5', '00:01:00.0', '-3', '36:00', '2026-12-24']);
  // Joined cells hold one value.
  const book = new Workbook();
  book.addWorksheet('A').getCell('A1').value = 7; book.worksheets[0]!.mergeCells('A1:B2');
  expect((await sheet(await bytesOf(book))).sheets[0]!.rows).toEqual([[[7, 0]]]);
}, 30_000);

test('the preview of a saved file goes with it, and one of a waiting file leaves nothing', async () => {
  const { home } = temporaryHome();
  const app = openApp(home, { keychain: memoryKeychain(), logsPath: ':memory:', fetch: async () => { throw new Error('No request is expected'); } });
  after.push(app.close);
  const call = async (method: string, path: string, body?: unknown) => await dispatch(app.routes, new Request(`http://localhost${path}`, { method, ...(body ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}) })) as unknown;
  const count = (table: string) => (app.store.db.query(`SELECT count(*) AS n FROM ${table}`).get() as { n: number }).n;
  const data = wordFile(heading('Oven offer')).toString('base64');
  const lines = spyOn(app.logger, 'log');
  const before = [count('raw_inputs'), count('records'), count('audit_events')];
  expect(await call('POST', '/api/chat-files/view', { name: 'offer.docx', data }) as OfficeFile).toMatchObject({ kind: 'word', blocks: [{ level: 1 }] });
  expect([count('raw_inputs'), count('records'), count('audit_events')]).toEqual(before);
  expect(JSON.stringify(lines.mock.calls)).not.toContain('Oven');
  expect(await call('POST', '/api/chat-files/view', { name: 'prices.xlsx', data: Buffer.from(workbook('A1')).toString('base64') }) as OfficeFile).toMatchObject({ kind: 'sheet', sheets: [{ rows: [[[7, 0]]] }] });
  // Other documents are not drawn. Their words are shown, and nothing of them stays.
  for (const [name, kind] of [['libreoffice.odt', ODT], ['libreoffice.ods', ODS], ['libreoffice.odp', ODP], ['libreoffice.epub', EPUB], ['libreoffice.rtf', RTF]] as const) {
    const bytes = readFileSync(join(import.meta.dir, 'fixtures', name));
    const { text } = await extractDocument(bytes, kind);
    expect(text.trim().length).toBeGreaterThan(20);
    expect(await call('POST', '/api/chat-files/view', { name, data: bytes.toString('base64') })).toEqual({ kind: 'words', text: text.trim() });
  }
  expect([count('raw_inputs'), count('records'), count('audit_events')]).toEqual(before);
  await expect(call('POST', '/api/chat-files/view', { name: 'offer.txt', data: 'QQ==' })).rejects.toMatchObject({ code: 'data_file_format' });
  const { original } = await call('POST', '/api/chat-files', { name: 'offer.docx', data }) as { original: { id: string; record: string } };
  expect(await call('GET', `/api/chat-files/view/${original.id}`)).toMatchObject({ kind: 'word' });
  const { token } = await call('GET', `/api/records/${original.record}/erase`) as { token: string };
  const heavy = await call('POST', '/api/chat-files', { name: 'other.docx', data: wordFile(says('Other')).toString('base64') }) as { original: { id: string } };
  app.store.db.query("UPDATE raw_extracts SET error = 'data_file_heavy' WHERE raw_id = ?").run(heavy.original.id);
  await expect(call('GET', `/api/chat-files/view/${heavy.original.id}`)).rejects.toMatchObject({ code: 'data_file_heavy' });
  await call('POST', `/api/records/${original.record}/erase`, { token, confirm: true });
  await expect(call('GET', `/api/chat-files/view/${original.id}`)).rejects.toMatchObject({ code: 'not_found' });
  await expect(call('GET', '/api/chat-files/view/none')).rejects.toMatchObject({ code: 'not_found' });
});
