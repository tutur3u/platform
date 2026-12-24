import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ODP } from '../src/data/office-types';
import { extractDocument, READ_LIMITS } from '../src/data/text-extract';
import { openFile, row } from './open-files';

const read = async (bytes: Buffer, limits = READ_LIMITS) => (await extractDocument(bytes, ODP, undefined, limits)).text;
const box = (inside: string, kind = '') => `<draw:frame ${kind && `presentation:class="${kind}"`}><draw:text-box>${inside.startsWith('<') ? inside : `<text:p>${inside}</text:p>`}</draw:text-box></draw:frame>`;
const page = (inside: string, style = 'dp1') => `<draw:page draw:name="page" draw:style-name="${style}" draw:master-page-name="Default">${inside}</draw:page>`;

test('a presentation is read slide by slide, with titles, points, tables, comments and notes', async () => {
  const automatic = '<style:style style:name="dp1" style:family="drawing-page"/><style:style style:name="dp2" style:family="drawing-page"><style:drawing-page-properties presentation:visibility="hidden"/></style:style>';
  const text = await read(openFile('presentation', [
    '<presentation:footer-decl presentation:name="f">Every slide</presentation:footer-decl>',
    page(`${box('First by place')}${box('Kế hoạch<text:line-break/>bến cảng', 'title')}${box('<text:list><text:list-item><text:p>Survey</text:p><text:list><text:list-item><text:p>Divers</text:p></text:list-item></text:list></text:list-item><text:list-item><text:p>Build</text:p></text:list-item></text:list>', 'outline')}
      <office:annotation><dc:creator>Mai</dc:creator><dc:date>2026-11-04T08:00:00</dc:date><text:p>Too long?</text:p></office:annotation>
      <presentation:notes><draw:page-thumbnail/>${box('Ask about the crane.', 'notes')}${box('<text:p><text:page-number>1</text:page-number></text:p>', 'page-number')}</presentation:notes>`),
    page('<draw:frame><draw:image xlink:href="Pictures/a.png"/></draw:frame>'),
    page(`${box('Costs', 'title')}<draw:frame><table:table>${row('Item', 'Price')}${row('Crane', '1200')}</table:table><draw:image xlink:href="a.png"/></draw:frame><draw:g><draw:custom-shape><text:p>In a group</text:p></draw:custom-shape></draw:g>`, 'dp2'),
  ].join(''), { automatic, meta: '<meta:initial-creator>Mai</meta:initial-creator>' }));
  expect(text).toBe([
    'Author: Mai', 'Not read: 1 picture without a description', '',
    'Slide 1: Kế hoạch bến cảng', 'First by place', '- Survey\n  - Divers\n- Build', 'Comment (Mai, 2026-11-04): Too long?', 'Notes: Ask about the crane.', '',
    'Slide 3 (hidden): Costs', 'Item\tPrice\nCrane\t1200', 'In a group',
  ].join('\n'));
}, 30_000);

test('a presentation without words gives no text, and another file under its name is refused', async () => {
  expect(await read(openFile('presentation', page('<draw:frame/>') + page('')))).toBe('');
  for (const bytes of [Buffer.from('PK\x03\x04 nothing'), openFile('text', '<text:p>x</text:p>')]) await expect(read(bytes)).rejects.toMatchObject({ code: 'data_file_invalid' });
  // Far more slides than are kept.
  expect(await read(openFile('presentation', page(box('harbour')).repeat(100_000)), { ...READ_LIMITS, ms: 30_000 })).toHaveLength(400_000);
}, 60_000);

// Made with LibreOffice from invented words.
test('a file of another program is read', async () => {
  expect(await read(readFileSync(join(import.meta.dir, 'fixtures', 'libreoffice.odp')))).toBe([
    'Slide 1',
    'Bến cảng 2026',
    '- Cần cẩu',
    'Notes: Nói về dầu',
  ].join('\n'));
}, 30_000);
