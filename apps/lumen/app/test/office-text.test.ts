import { expect, spyOn, test } from 'bun:test';
import { DOCX, parseDocument } from '../src/data/document-parse';
import { extractDocument } from '../src/data/text-extract';
import { row, says, wordFile } from './office-files';

const main = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const text = async (body: string, more: Record<string, string> = {}) => (await extractDocument(wordFile(body, [], more), DOCX)).text;
const notes = (kind: 'footnote' | 'endnote', all: [id: number, inside: string, type?: string][]) =>
  `<w:${kind}s xmlns:w="${main}">${all.map(([id, inside, type]) => `<w:${kind} w:id="${id}"${type ? ` w:type="${type}"` : ''}>${inside}</w:${kind}>`).join('')}</w:${kind}s>`;
const to = (kind: 'footnote' | 'endnote', id: number) => `<w:r><w:${kind}Reference w:id="${id}"/></w:r>`;
const run = (words: string) => `<w:r><w:t xml:space="preserve">${words}</w:t></w:r>`;

test('the footnotes and endnotes of a Word file are read, each with the place it belongs to', async () => {
  const body = `<w:p>${run('The rent is fixed')}${to('footnote', 2)}${run(' for a year.')}</w:p><w:tbl>${row(['Deposit'])}</w:tbl><w:p>${run('It ends in May')}${to('endnote', 2)}${run(', as said')}${to('footnote', 2)}</w:p>`;
  expect(await text(body, {
    'word/footnotes.xml': notes('footnote', [[0, says('line'), 'separator'], [2, `<w:p>${run('Except for water')}${to('footnote', 3)}</w:p>`], [3, says('Paid by meter')], [4, says('Nobody points here')]]),
    'word/endnotes.xml': notes('endnote', [[2, says('Or in June')]]),
  })).toBe('The rent is fixed [note 1] for a year.\n\nDeposit\n\nIt ends in May [note 2], as said [note 1]\n\n[note 1] Except for water [note 3]\n\n[note 2] Or in June\n\n[note 3] Paid by meter\n\n');
}, 20_000);

test('a line break in a Word file parts two words, and ticked boxes are told from empty ones', async () => {
  const box = (on: boolean) => `<w:sdt><w:sdtPr><w14:checkbox xmlns:w14="http://schemas.microsoft.com/office/word/2010/wordml"><w14:checked w14:val="${on ? 1 : 0}"/></w14:checkbox></w:sdtPr><w:sdtContent>${run(on ? '☒' : '☐')}</w:sdtContent></w:sdt>`;
  expect(await text(`<w:p>${run('12 Tran Phu')}<w:r><w:br/></w:r>${run('Hanoi')}<w:r><w:br w:type="page"/></w:r>${run('Next')}</w:p><w:p>${box(true)}${run(' yes ')}${box(false)}${run(' no')}</w:p>`))
    .toBe('12 Tran Phu\nHanoi\nNext\n\n[x] yes [ ] no\n\n');
}, 20_000);

test('words in every kind of shape are read once', async () => {
  const shape = (name: string) => `<w:p><w:r><mc:AlternateContent xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"><mc:Choice Requires="wps"><w:drawing><wps:txbx xmlns:wps="http://schemas.microsoft.com/office/word/2010/wordprocessingShape"><w:txbxContent>${says(`In ${name}`)}</w:txbxContent></wps:txbx></w:drawing></mc:Choice>
    <mc:Fallback><w:pict><v:${name} xmlns:v="urn:schemas-microsoft-com:vml"><v:textbox><w:txbxContent>${says(`In ${name}`)}</w:txbxContent></v:textbox></v:${name}></w:pict></mc:Fallback></mc:AlternateContent></w:r></w:p>`;
  const names = ['rect', 'roundrect', 'shape', 'oval', 'line', 'polyline', 'arc', 'curve'];
  expect((await text(names.map(shape).join(''))).split('\n').filter(Boolean)).toEqual(names.map((name) => `In ${name}`));
}, 20_000);

test('rules for HTML that a Word file brings along are not worked through', async () => {
  const { default: rules } = await import('mammoth/lib/docx/style-map.js' as string) as { default: { readStyleMap: () => Promise<unknown> } };
  let used = false;
  // What mammoth finds in the file is handed over in any case. Only reading it takes long.
  const read = spyOn(rules, 'readStyleMap').mockImplementation(() => Promise.resolve([{ toString: () => { used = true; return 'p => h1'; } }]));
  try {
    expect((await parseDocument(Buffer.from(wordFile(says('Hello'))), DOCX)).text).toBe('Hello\n\n');
    expect(read).toHaveBeenCalled();
    expect(used).toBe(false);
  } finally { read.mockRestore(); }
}, 20_000);
