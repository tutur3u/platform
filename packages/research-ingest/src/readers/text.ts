import { PageBuilder, type Reader } from '../types';

/** Decodes UTF-8 (with or without BOM) and falls back to Windows-1252 for legacy exports. */
export function decodeText(bytes: Uint8Array): {
  text: string;
  encoding: string;
} {
  const body =
    bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf
      ? bytes.subarray(3)
      : bytes;
  try {
    return {
      text: new TextDecoder('utf-8', { fatal: true }).decode(body),
      encoding: 'utf-8',
    };
  } catch {
    try {
      return {
        text: new TextDecoder('windows-1252').decode(body),
        encoding: 'windows-1252',
      };
    } catch {
      return {
        text: String.fromCharCode(...body.subarray(0, 1_000_000)),
        encoding: 'latin1',
      };
    }
  }
}

const pageUnits = 3_000;

/** Plain text: paragraphs as segments, pages of roughly 3,000 characters split at line breaks. */
export const readText: Reader = async (bytes, context) => {
  const { text, encoding } = decodeText(bytes);
  const builder = new PageBuilder(context.fileId, context.limits);
  builder.startPage('text');
  let pageLength = 0;
  for (const line of text.replace(/\r\n?/g, '\n').split('\n')) {
    if (pageLength > pageUnits && line.trim() === '') {
      if (!builder.startPage('text')) break;
      pageLength = 0;
      continue;
    }
    if (!builder.add(line, 'line')) break;
    pageLength += line.length + 1;
  }
  return builder.finish(
    [],
    encoding === 'utf-8' ? [] : [`decoded-as-${encoding}`]
  );
};

/** RFC 4180 parser with quoted fields, embedded newlines and a detected delimiter. */
export function parseDelimited(
  text: string,
  maxRows: number
): { rows: string[][]; delimiter: string; truncated: boolean } {
  const firstLines = text.split(/\r?\n/, 10).filter((line) => line.length > 0);
  const delimiter =
    [',', ';', '\t', '|']
      .map((candidate) => ({
        candidate,
        count: firstLines.map((line) => line.split(candidate).length - 1),
      }))
      .filter(({ count }) => (count[0] ?? 0) > 0)
      .sort((a, b) => {
        const stable = (counts: number[]) =>
          counts.every((value) => value === counts[0]) ? 1 : 0;
        return (
          stable(b.count) - stable(a.count) ||
          (b.count[0] ?? 0) - (a.count[0] ?? 0)
        );
      })[0]?.candidate ?? ',';
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let index = 0; index < text.length; index++) {
    const char = text[index] as string;
    if (quoted) {
      if (char === '"' && text[index + 1] === '"') {
        field += '"';
        index++;
      } else if (char === '"') quoted = false;
      else field += char;
      continue;
    }
    if (char === '"' && field === '') quoted = true;
    else if (char === delimiter) {
      row.push(field);
      field = '';
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && text[index + 1] === '\n') index++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
      if (rows.length >= maxRows)
        return { rows, delimiter, truncated: index < text.length - 1 };
    } else field += char;
  }
  if (field !== '' || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return { rows, delimiter, truncated: false };
}

const rowsPerPage = 200;

/** CSV/TSV: one segment per row (cells joined by " | "), the header repeated on every page. */
export const readCsv: Reader = async (bytes, context) => {
  const { text } = decodeText(bytes);
  const maxRows = context.limits.maxPagesPerDocument * rowsPerPage;
  const { rows, delimiter, truncated } = parseDelimited(text, maxRows);
  const builder = new PageBuilder(context.fileId, context.limits);
  const header = rows[0] ?? [];
  for (let index = 1; index < Math.max(rows.length, 2); index++) {
    if ((index - 1) % rowsPerPage === 0) {
      if (!builder.startPage('table')) break;
      builder.add(header.join(' | '), 'header', { meta: { row: 1 } });
    }
    const row = rows[index];
    if (!row) break;
    if (!builder.add(row.join(' | '), 'row', { meta: { row: index + 1 } }))
      break;
  }
  if (truncated) builder.truncated = true;
  return builder.finish(
    [],
    [`delimiter:${delimiter === '\t' ? 'tab' : delimiter}`]
  );
};
