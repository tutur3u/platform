import { inflateRawSync } from 'node:zlib';
import { LumenError } from '../errors';
import { RAW_MAX_TEXT } from './raw-types';

export const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
export const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

export interface TextResult { text: string; title?: string; date?: string; site?: string }

/** A page may leave out <html>, <head> and <body>. The parser does not add them as a browser does, and then finds no text. */
async function openPage(page: string) {
  const { parseHTML } = await import('linkedom');
  const { document } = parseHTML(page);
  const root = document.documentElement;
  const [first, second] = root?.localName === 'html' ? [...root.children].map((element) => element.localName) : [];
  // It finds only a body that comes first or right after the head.
  if (first === 'body' || (first === 'head' && second === 'body')) return document;
  const inside = page.replace(/<!doctype[^<>]*>|<\/?(?:html|head|body)(?:[\s/][^<>]*)?>/gi, '');
  const whole = parseHTML(`<html><head></head><body>${inside}</body></html>`).document;
  for (const element of whole.querySelectorAll('title, meta')) whole.head.append(element);
  return whole;
}

async function extractHtml(bytes: Uint8Array): Promise<TextResult> {
  const { Readability } = await import('@mozilla/readability');
  const document = await openPage(new TextDecoder().decode(bytes).slice(0, 2 * 1024 * 1024));
  for (const element of document.querySelectorAll('script, style, noscript, iframe, object, embed, svg, template, [hidden]')) element.remove();
  const fallback = document.body.textContent ?? '';
  const article = new Readability(document as Document, { maxElemsToParse: 30_000, charThreshold: 100 }).parse();
  return {
    text: (article?.textContent || fallback).trim().slice(0, RAW_MAX_TEXT),
    title: article?.title || document.title || undefined,
    site: article?.siteName ?? undefined,
    date: article?.publishedTime ?? undefined,
  };
}

/** Bound expanded Office archives before passing them to a document parser. */
export function checkOfficeZip(bytes: Buffer) {
  let end = bytes.length - 22;
  const minimum = Math.max(0, bytes.length - 65_557);
  while (end >= minimum && bytes.readUInt32LE(end) !== 0x06054b50) end -= 1;
  if (end < minimum) throw new LumenError('data_file_invalid');
  const directory = bytes.readUInt32LE(end + 16);
  // The parsers find the list of parts in their own way when these disagree, and would unpack parts not checked here.
  if (bytes.readUInt32LE(end + 4) !== 0 || bytes.readUInt16LE(end + 8) !== bytes.readUInt16LE(end + 10) ||
    directory + bytes.readUInt32LE(end + 12) !== end) throw new LumenError('data_file_invalid');
  let offset = directory;
  const count = bytes.readUInt16LE(end + 10);
  if (count > 2_000) throw new LumenError('data_size', 413);
  let remaining = 64 * 1024 * 1024;
  for (let index = 0; index < count; index += 1) {
    if (offset + 46 > end || bytes.readUInt32LE(offset) !== 0x02014b50) throw new LumenError('data_file_invalid');
    const flags = bytes.readUInt16LE(offset + 8);
    const method = bytes.readUInt16LE(offset + 10);
    const compressed = bytes.readUInt32LE(offset + 20);
    const expected = bytes.readUInt32LE(offset + 24);
    const local = bytes.readUInt32LE(offset + 42);
    if (expected > remaining) throw new LumenError('data_size', 413);
    if (local + 30 > directory || bytes.readUInt32LE(local) !== 0x04034b50 ||
      flags & 1 || bytes.readUInt16LE(local + 8) !== method || (method !== 0 && method !== 8)) {
      throw new LumenError('data_file_invalid');
    }
    const start = local + 30 + bytes.readUInt16LE(local + 26) + bytes.readUInt16LE(local + 28);
    if (start + compressed > directory) throw new LumenError('data_file_invalid');
    let length: number;
    try {
      length = method === 0 ? compressed : inflateRawSync(bytes.subarray(start, start + compressed), { maxOutputLength: Math.max(1, expected) }).length;
    } catch {
      throw new LumenError('data_file_invalid');
    }
    if (length !== expected) throw new LumenError('data_file_invalid');
    remaining -= length;
    offset += 46 + bytes.readUInt16LE(offset + 28) + bytes.readUInt16LE(offset + 30) + bytes.readUInt16LE(offset + 32);
  }
  // One part more than the list claims has not been checked either.
  if (offset !== end) throw new LumenError('data_file_invalid');
}

/** Reads a document in this process. A file from outside goes through `extractDocument`, which limits it. */
export async function parseDocument(bytes: Buffer, mime: string): Promise<TextResult> {
  if (mime === 'text/html') return extractHtml(bytes);
  if (mime === 'application/pdf') {
    const { getResolvedPDFJS } = await import('unpdf');
    const { getDocument } = await getResolvedPDFJS();
    const task = getDocument({ data: new Uint8Array(bytes), maxImageSize: 16_777_216, enableXfa: false });
    const pdf = await task.promise;
    try {
      const paragraphs: string[] = [];
      let total = 0;
      for (let pageNumber = 1; pageNumber <= Math.min(pdf.numPages, 200); pageNumber += 1) {
        const page = await pdf.getPage(pageNumber);
        const pageContent = await page.getTextContent();
        const text = pageContent.items.map((item) => 'str' in item ? item.str : '').join(' ');
        if (total + text.length > RAW_MAX_TEXT) break;
        total += text.length;
        paragraphs.push(text);
        page.cleanup();
      }
      return { text: paragraphs.join('\n\n') };
    } finally {
      await task.destroy();
    }
  }
  if (mime === DOCX) {
    checkOfficeZip(bytes);
    const { extractRawText } = await import('mammoth');
    const result = await extractRawText({ buffer: bytes });
    return { text: result.value.slice(0, RAW_MAX_TEXT) };
  }
  if (mime === XLSX) {
    checkOfficeZip(bytes);
    const { Workbook } = await import('exceljs');
    const workbook = new Workbook();
    // exceljs makes one object for every cell these cover, and a rule over a whole sheet covers 17 billion.
    // None of them holds text, so they are left out before anything is expanded.
    Object.defineProperty(workbook.definedNames, 'model', { get: () => [], set() {} });
    await workbook.xlsx.load(new Uint8Array(bytes).buffer, { ignoreNodes: ['cols', 'dataValidations', 'mergeCells'] });
    const lines: string[] = [];
    let length = 0;
    for (const sheet of workbook.worksheets.slice(0, 20)) {
      lines.push(sheet.name);
      sheet.eachRow((row) => {
        if (length >= RAW_MAX_TEXT) return;
        const cells: string[] = [];
        row.eachCell({ includeEmpty: true }, (cell, column) => {
          if (column <= 100) cells.push(cell.text.slice(0, 4_000));
        });
        const text = cells.join('\t').slice(0, RAW_MAX_TEXT - length);
        lines.push(text);
        length += text.length + 1;
      });
    }
    return { text: lines.join('\n').slice(0, RAW_MAX_TEXT) };
  }
  return { text: bytes.toString('utf8').slice(0, RAW_MAX_TEXT) };
}
