import { describe, expect, it } from 'vitest';
import {
  buildZip,
  serverParser,
  singleSheetEntries,
  workbookToEntries,
  type ZipEntrySpec,
} from './_xlsx-test-fixtures.js';
import { SheetFileError } from './file-limits.js';
import { MAIN, OFFICE } from './file-ooxml-xml.js';
import type { SheetFileWorkbook } from './file-values.js';
import { importXlsx } from './file-xlsx-import.js';

describe('server-side XLSX import parser', () => {
  it('round-trips a multi-sheet deflated workbook with formulas, literals, numbers, booleans, and entities', async () => {
    const source: SheetFileWorkbook = {
      sheets: [
        {
          name: 'Q1 Budget',
          cells: [
            { row: 0, column: 0, value: { kind: 'string', text: '=1+1' } },
            {
              row: 0,
              column: 1,
              value: { kind: 'string', text: 'R&D <2026> "A"' },
            },
            { row: 0, column: 2, value: { kind: 'number', value: 0 } },
            { row: 0, column: 3, value: { kind: 'number', value: -12.75 } },
            { row: 1, column: 0, value: { kind: 'boolean', value: true } },
            { row: 1, column: 1, value: { kind: 'boolean', value: false } },
            {
              row: 1,
              column: 2,
              value: { kind: 'formula', formula: '=SUM(C1:D1)' },
            },
            {
              row: 1,
              column: 3,
              value: { kind: 'formula', formula: '=IF(A2,Summary!A1,0)' },
            },
          ],
        },
        {
          name: 'Summary',
          cells: [
            { row: 0, column: 0, value: { kind: 'number', value: 2500 } },
            {
              row: 2,
              column: 1,
              value: { kind: 'string', text: "Line1\nLine'2'" },
            },
          ],
        },
      ],
    };

    const firstArchive = await buildZip(
      workbookToEntries(source, { deflate: true, includeOptionalParts: true })
    );
    const firstParsed = await importXlsx(firstArchive, serverParser());
    expect(firstParsed).toEqual(source);

    const secondArchive = await buildZip(workbookToEntries(firstParsed));
    const secondParsed = await importXlsx(secondArchive, serverParser());
    expect(secondParsed).toEqual(source);
  });

  it('preserves cell types, OOXML escapes, cached-value-independent formulas, and omits empty cells', async () => {
    const entries = singleSheetEntries(
      `<worksheet xmlns="${MAIN}"><sheetData>
        <row r="1">
          <c r="A1" t="inlineStr"><is><t>=HYPERLINK("http://evil","x")</t></is></c>
          <c r="B1" t="str"><v>=2+2</v></c>
          <c r="C1" t="str"><v>A_x000A_B</v></c>
          <c r="D1"><v>2.5e3</v></c>
          <c r="E1" t="b"><v>0</v></c>
          <c r="F1"/>
          <c r="G1" t="inlineStr"><is><t></t></is></c>
        </row>
        <row r="2">
          <c r="A2" t="n"><f t="normal">ROUND(D1/3,2)</f><v>999</v></c>
          <c r="B2" t="b"><f>AND(E1,TRUE)</f><v>1</v></c>
          <c r="C2" t="str"><f>IF(E1,"yes","no")</f><v>stale</v></c>
        </row>
      </sheetData></worksheet>`
    );
    const parsed = await importXlsx(await buildZip(entries), serverParser());
    expect(parsed.sheets[0]?.cells).toEqual([
      {
        row: 0,
        column: 0,
        value: { kind: 'string', text: '=HYPERLINK("http://evil","x")' },
      },
      { row: 0, column: 1, value: { kind: 'string', text: '=2+2' } },
      { row: 0, column: 2, value: { kind: 'string', text: 'A\nB' } },
      { row: 0, column: 3, value: { kind: 'number', value: 2500 } },
      { row: 0, column: 4, value: { kind: 'boolean', value: false } },
      {
        row: 1,
        column: 0,
        value: { kind: 'formula', formula: '=ROUND(D1/3,2)' },
      },
      {
        row: 1,
        column: 1,
        value: { kind: 'formula', formula: '=AND(E1,TRUE)' },
      },
      {
        row: 1,
        column: 2,
        value: { kind: 'formula', formula: '=IF(E1,"yes","no")' },
      },
    ]);
  });

  it('rejects malformed OOXML, XXE, invalid UTF-8, deep nesting, disallowed formulas, and schema violations', async () => {
    const cases: [string, () => ZipEntrySpec[]][] = [
      [
        'invalid UTF-8 bytes',
        () =>
          singleSheetEntries('', {
            'xl/worksheets/sheet1.xml': {
              name: 'xl/worksheets/sheet1.xml',
              body: Uint8Array.from([0x3c, 0xff, 0xfe, 0x3e]),
            },
          }),
      ],
      [
        'DOCTYPE / XXE declaration',
        () =>
          singleSheetEntries(
            `<!DOCTYPE worksheet [<!ENTITY xxe "boom">]><worksheet xmlns="${MAIN}"><sheetData/></worksheet>`
          ),
      ],
      [
        'invalid XML comment',
        () =>
          singleSheetEntries(
            `<!-- bad -- comment --><worksheet xmlns="${MAIN}"><sheetData/></worksheet>`
          ),
      ],
      [
        'truncated XML markup',
        () =>
          singleSheetEntries(
            `<worksheet xmlns="${MAIN}"><sheetData><row r="1"><c r="A1"><v>1</v></row></sheetData></worksheet>`
          ),
      ],
      [
        'xml:base attribute',
        () =>
          singleSheetEntries(
            `<worksheet xmlns="${MAIN}" xml:base="https://evil.example/"><sheetData/></worksheet>`
          ),
      ],
      [
        'deeply nested XML (>64 levels)',
        () =>
          singleSheetEntries(
            `<worksheet xmlns="${MAIN}">${'<sheetData>'.repeat(66)}${'</sheetData>'.repeat(66)}</worksheet>`
          ),
      ],
      [
        'disallowed formula function (HYPERLINK)',
        () =>
          singleSheetEntries(
            `<worksheet xmlns="${MAIN}"><sheetData><row r="1"><c r="A1"><f>HYPERLINK("http://x","y")</f></c></row></sheetData></worksheet>`
          ),
      ],
      [
        'external workbook formula reference',
        () =>
          singleSheetEntries(
            `<worksheet xmlns="${MAIN}"><sheetData><row r="1"><c r="A1"><f>[other.xlsx]Sheet1!A1</f></c></row></sheetData></worksheet>`
          ),
      ],
      [
        'shared formula semantics',
        () =>
          singleSheetEntries(
            `<worksheet xmlns="${MAIN}"><sheetData><row r="1"><c r="A1"><f t="shared" si="0">A2+1</f></c></row></sheetData></worksheet>`
          ),
      ],
      [
        'definedNames in workbook',
        () =>
          singleSheetEntries(
            `<worksheet xmlns="${MAIN}"><sheetData/></worksheet>`,
            {
              'xl/workbook.xml': {
                name: 'xl/workbook.xml',
                body: `<workbook xmlns="${MAIN}" xmlns:r="${OFFICE}"><sheets><sheet name="Data" sheetId="1" r:id="rId1"/></sheets><definedNames><definedName name="X">1</definedName></definedNames></workbook>`,
                deflate: true,
              },
            }
          ),
      ],
      [
        'error cell type t="e"',
        () =>
          singleSheetEntries(
            `<worksheet xmlns="${MAIN}"><sheetData><row r="1"><c r="A1" t="e"><v>#DIV/0!</v></c></row></sheetData></worksheet>`
          ),
      ],
      [
        'invalid boolean value',
        () =>
          singleSheetEntries(
            `<worksheet xmlns="${MAIN}"><sheetData><row r="1"><c r="A1" t="b"><v>2</v></c></row></sheetData></worksheet>`
          ),
      ],
      [
        'overflow number 1e309',
        () =>
          singleSheetEntries(
            `<worksheet xmlns="${MAIN}"><sheetData><row r="1"><c r="A1"><v>1e309</v></c></row></sheetData></worksheet>`
          ),
      ],
      [
        'NUL escape _x0000_',
        () =>
          singleSheetEntries(
            `<worksheet xmlns="${MAIN}"><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>a_x0000_b</t></is></c></row></sheetData></worksheet>`
          ),
      ],
      [
        'lone surrogate escape _xD800_',
        () =>
          singleSheetEntries(
            `<worksheet xmlns="${MAIN}"><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>a_xD800_b</t></is></c></row></sheetData></worksheet>`
          ),
      ],
      [
        'cell outside declared dimension',
        () =>
          singleSheetEntries(
            `<worksheet xmlns="${MAIN}"><dimension ref="A1:B2"/><sheetData><row r="3"><c r="A3"><v>1</v></c></row></sheetData></worksheet>`
          ),
      ],
      [
        'out-of-order columns',
        () =>
          singleSheetEntries(
            `<worksheet xmlns="${MAIN}"><sheetData><row r="1"><c r="B1"><v>1</v></c><c r="A1"><v>2</v></c></row></sheetData></worksheet>`
          ),
      ],
      [
        'cell metadata attribute cm',
        () =>
          singleSheetEntries(
            `<worksheet xmlns="${MAIN}"><sheetData><row r="1"><c r="A1" cm="1"><v>1</v></c></row></sheetData></worksheet>`
          ),
      ],
      [
        'missing _rels/.rels package part',
        () =>
          workbookToEntries({ sheets: [{ name: 'S', cells: [] }] }).filter(
            (entry) => entry.name !== '_rels/.rels'
          ),
      ],
      [
        'out-of-bounds shared string index',
        () =>
          singleSheetEntries(
            `<worksheet xmlns="${MAIN}"><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c></row></sheetData></worksheet>`
          ),
      ],
    ];

    for (const [label, build] of cases) {
      const bytes = await buildZip(build());
      await expect(importXlsx(bytes, serverParser()), label).rejects.toThrow(
        SheetFileError
      );
    }
  });
});
