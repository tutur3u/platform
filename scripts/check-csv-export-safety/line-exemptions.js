/**
 * Exact-line exemptions for the CSV export guard. A file listed here is
 * checked like any other file after each exempt line is blanked, so a CSV
 * write added anywhere else in it is still reported. Each entry is one full
 * line (trimmed) that must occur exactly once in its file and must still be
 * an export signal on its own; otherwise the entry fails as stale or
 * ambiguous.
 */
const LINE_EXEMPTIONS = new Map([
  [
    'apps/lumen/app/src/data/document-parse.ts',
    {
      reason:
        'Spreadsheet importer: exceljs only reads an uploaded workbook here; it writes no sheet.',
      lines: ["const { Workbook } = await import('exceljs');"],
    },
  ],
  [
    'apps/lumen/app/src/data/sheet-cell.ts',
    {
      reason:
        'Spreadsheet importer: reads the cells of an opened workbook and corrects how exceljs reads them; it writes no sheet.',
      lines: [
        "import type { Cell } from 'exceljs';",
        "const { default: reader } = await import('exceljs/lib/xlsx/xform/sheet/cell-xform.js') as { default: { prototype: Reader; kept?: true } };",
        "const { default: book } = await import('exceljs/lib/xlsx/xform/book/workbook-properties-xform.js') as { default: { prototype: { model?: { date1904?: boolean }; parseOpen(node: { name: string; attributes: Record<string, string> }): boolean } } };",
        "const { default: formats } = await import('exceljs/lib/xlsx/xform/style/numfmt-xform.js') as { default: { prototype: { model?: { formatCode?: string }; parseOpen(node: { attributes: Record<string, string> }): boolean } } };",
        "const { default: known } = await import('exceljs/lib/xlsx/defaultnumformats.js') as { default: Record<number, { f?: string }> };",
      ],
    },
  ],
  [
    'apps/lumen/app/src/previews/kinds.ts',
    {
      reason:
        'Table preview: this line recognizes the type of a file that is opened; it writes no CSV.',
      lines: [
        "if (/\\.(?:csv|tsv)$/i.test(name) || mime === 'text/csv') return 'csv';",
      ],
    },
  ],
  [
    'apps/lumen/app/src/previews/read-table.ts',
    {
      reason:
        'Table preview: a type of the workbook that is read into a table on screen; it writes no sheet.',
      lines: ["import type { Worksheet } from 'exceljs';"],
    },
  ],
  [
    'apps/mobile-react-native/src/features/finance/reportTypes.ts',
    {
      reason:
        'Type of the finished export file; transactionExportLogic.ts writes its cells and mirrors the trigger.',
      lines: ["readonly mimeType: 'text/csv';"],
    },
  ],
  [
    'apps/mobile-react-native/src/preview/sampleScreensA2.tsx',
    {
      reason: 'Sample entry of a file list; it writes no CSV.',
      lines: ["contentType: 'text/csv',"],
    },
  ],
  [
    'packages/research-ingest/src/sniff.ts',
    {
      reason:
        'Content sniffer: these lines name the detected media type of an incoming file; it writes no CSV.',
      lines: [
        "csv: { kind: 'csv', mediaType: 'text/csv' },",
        "return detected('csv', 'extension', 'text/tab-separated-values');",
      ],
    },
  ],
  [
    'packages/research-generator/src/render/documents.ts',
    {
      reason:
        'Synthetic fixture renderer: the ledger fixture is labelled text/csv; its cells are generated fictional values whose exact bytes are the ground truth readers must recover.',
      lines: ["mediaType: 'text/csv',"],
    },
  ],
]);

// Canary bundles the same read-only workbook and preview parsers as Lumen.
// Each exact line is checked independently in both source trees.
for (const file of [
  'data/document-parse.ts',
  'data/sheet-cell.ts',
  'previews/kinds.ts',
]) {
  LINE_EXEMPTIONS.set(
    `apps/desktop/app/pages/src/${file}`,
    LINE_EXEMPTIONS.get(`apps/lumen/app/src/${file}`)
  );
}

/**
 * Blanks each exempt line of `source` (keeping line numbers) and reports
 * entries that no longer match exactly one line or no longer signal.
 *
 * @param {string} source
 * @param {readonly string[]} lines
 * @param {(text: string) => unknown[]} signals export signals of a snippet
 * @returns {{ source: string, problems: { line: number, rule: string, message: string }[] }}
 */
function maskExemptLines(source, lines, signals) {
  const fileLines = source.split('\n');
  const problems = [];
  for (const exempt of lines) {
    const hits = [];
    fileLines.forEach((line, index) => {
      if (line.trim() === exempt) hits.push(index);
    });
    if (hits.length === 0 || signals(exempt).length === 0) {
      problems.push({
        line: (hits[0] ?? 0) + 1,
        rule: 'stale-entry',
        message: `exempt line no longer present or no longer an export signal; remove it: ${exempt}`,
      });
      continue;
    }
    if (hits.length > 1) {
      problems.push({
        line: hits[1] + 1,
        rule: 'exemption',
        message: `exempt line occurs ${hits.length} times; each exemption covers exactly one line: ${exempt}`,
      });
      continue;
    }
    fileLines[hits[0]] = ' '.repeat(fileLines[hits[0]].length);
  }
  return { source: fileLines.join('\n'), problems };
}

module.exports = { LINE_EXEMPTIONS, maskExemptLines };
