import { DOMParser } from '@xmldom/xmldom';
import { expect, it } from 'vitest';
import { resolveFileLimits } from './file-limits.js';
import { createOoxmlEntryParser } from './file-ooxml.js';
import { MAIN, OFFICE, RELS, TYPES } from './file-ooxml-xml.js';

const parser = createOoxmlEntryParser(
  new DOMParser({
    onError: () => {
      throw new Error('Malformed fixture XML');
    },
  })
);

const sheetPath = 'xl/worksheets/sheet1.xml';
const relPath = 'xl/_rels/workbook.xml.rels';
const mime = 'application/vnd.openxmlformats-officedocument.spreadsheetml.';

function workbook(cells: string, target = 'worksheets/sheet1.xml', mode = '') {
  return new Map([
    [
      '[Content_Types].xml',
      `<Types xmlns="${TYPES}">
      <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
      <Override PartName="/xl/workbook.xml" ContentType="${mime}sheet.main+xml"/>
      <Override PartName="/${sheetPath}" ContentType="${mime}worksheet+xml"/>
      <Override PartName="/xl/sharedStrings.xml" ContentType="${mime}sharedStrings+xml"/>
    </Types>`,
    ],
    [
      '_rels/.rels',
      `<Relationships xmlns="${RELS}"><Relationship Id="rId1" Type="${OFFICE}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    ],
    [
      'xl/workbook.xml',
      `<workbook xmlns="${MAIN}" xmlns:r="${OFFICE}"><sheets><sheet name="Budget" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    ],
    [
      relPath,
      `<Relationships xmlns="${RELS}"><Relationship Id="rId1" Type="${OFFICE}/worksheet" Target="${target}" ${mode}/><Relationship Id="rId2" Type="${OFFICE}/sharedStrings" Target="sharedStrings.xml"/></Relationships>`,
    ],
    [
      'xl/sharedStrings.xml',
      `<sst xmlns="${MAIN}" uniqueCount="1"><si><t>R&amp;D</t></si></sst>`,
    ],
    [
      sheetPath,
      `<worksheet xmlns="${MAIN}"><sheetData><row r="1">${cells}</row></sheetData></worksheet>`,
    ],
  ]);
}

it('preserves sparse typed values and decodes XML entities', () => {
  const entries = workbook(
    `
    <c r="A1" t="inlineStr"><is><t>=1+1</t></is></c>
    <c r="C1" t="s"><v>0</v></c>
    <c r="D1"><v>-2.5e1</v></c>
    <c r="E1" t="b"><v>1</v></c>
    <c r="F1"><f>SUM(D1,2)</f><v>-23</v></c>
  `,
    '/xl/worksheets/sheet1.xml'
  );
  expect(parser.parse(entries, resolveFileLimits())).toEqual({
    sheets: [
      {
        name: 'Budget',
        cells: [
          { row: 0, column: 0, value: { kind: 'string', text: '=1+1' } },
          { row: 0, column: 2, value: { kind: 'string', text: 'R&D' } },
          { row: 0, column: 3, value: { kind: 'number', value: -25 } },
          { row: 0, column: 4, value: { kind: 'boolean', value: true } },
          {
            row: 0,
            column: 5,
            value: { kind: 'formula', formula: '=SUM(D1,2)' },
          },
        ],
      },
    ],
  });
});

it.each([
  workbook('', 'worksheets/../worksheets/sheet1.xml'),
  workbook('', 'worksheets/sheet1.xml', 'TargetMode="External"'),
  workbook('').set(
    relPath,
    `<Relationships xmlns="${RELS}">
    <Relationship Id="rId1" Type="${OFFICE}/worksheet" Target="worksheets/sheet1.xml"/>
    <Relationship Id="rId2" Type="${OFFICE}/worksheet" Target="/xl/worksheets/sheet1.xml"/>
  </Relationships>`
  ),
  workbook('<c r="A1"><v>2</c>'),
  workbook('<c xmlns="urn:unexpected" r="A1"><v>2</v></c>'),
  workbook('<c r="A1"><f t="array" ref="A1:C1">SUM(1,2)</f></c>'),
])('rejects malformed or unsupported package %s', (entries) => {
  expect(() => parser.parse(entries, resolveFileLimits())).toThrow();
});

it('rejects sparse cells and declared rectangles beyond limits', () => {
  expect(() =>
    parser.parse(
      workbook('<c r="C1"><v>2</v></c>'),
      resolveFileLimits({ maxColumns: 2 })
    )
  ).toThrow(expect.objectContaining({ code: 'dimensions' }));
  const entries = workbook('').set(
    sheetPath,
    `<worksheet xmlns="${MAIN}"><dimension ref="A1:C3"/><sheetData/></worksheet>`
  );
  expect(() =>
    parser.parse(entries, resolveFileLimits({ maxGridCells: 8 }))
  ).toThrow(expect.objectContaining({ code: 'dimensions' }));
});
