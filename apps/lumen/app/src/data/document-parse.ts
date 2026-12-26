import { inflateRawSync } from 'node:zlib';
import { LumenError } from '../errors';
import { MAIL } from './mail-notes';
import { parseMail } from './mail-parse';
import { parseCode, parseNotebook } from './code-parse';
import { languageOf, NOTEBOOK } from './code-types';
import { parseEpub } from './epub-parse';
import { parseOdp } from './odp-parse';
import { parseOds } from './ods-parse';
import { parseOdt } from './odt-parse';
import { DOCX, EPUB, ODP, ODS, ODT, PPTX, RTF, XLSX } from './office-types';
import { RAW_MAX_TEXT } from './raw-types';
import { parseRtf } from './rtf-parse';
import { cellWords, keepResults, SHEET_LIMITS, sheetsLeft } from './sheet-cell';
import { type Parts, parseSlides } from './slides-parse';
import { wordText } from './word-text';

export { DOCX, PPTX, XLSX };

export interface TextResult {
  slides?: Awaited<ReturnType<typeof parseSlides>>['slides'];
  text: string; title?: string; date?: string; site?: string;
  /** Of a PDF with pages that have no text of their own, such as scans: the text of each page. */
  pages?: string[];
  /** Of a PDF that goes on after the last page that was read: how many pages it has. */
  of?: number;
  /** Characters in a file that is longer than what was read of it, 0 when nobody counted them. */
  chars?: number;
  /** The text as older versions read it, where a line about what was left out stands above it now. */
  plain?: string;
}
/** A page with fewer letters than this is a picture, perhaps with a number or a stamp on it. */
export const FEW_LETTERS = 16;
export const bare = (page: string) => (page.match(/[\p{L}\p{N}]/gu)?.length ?? 0) < FEW_LETTERS;

/** What `lookOf` in mail-styles.ts asks of <html> and <body>. A page can say thousands of other things there. */
const LOOKS = /^(?:style|class|id|hidden|bgcolor|background|text)$/i;
/** To a browser, what stands in these is only text. */
const AS_TEXT = /^(?:iframe|noembed|noframes)$/i;
const IN_HEAD = /^(?:title|meta|link|base|style|script|noscript|template)$/;
/** Whether something that a browser shows stands right in here, beside the elements that belong here. */
const beside = (parent: { childNodes: Iterable<Node> }, belongs: RegExp) => [...parent.childNodes].some(({ nodeType, nodeName, textContent }) =>
  nodeType === 3 ? /\S/.test(textContent ?? '') : nodeType === 1 && !belongs.test(nodeName.toLowerCase()));

/**
 * A page may leave out <html>, <head> and <body>, have them late or twice, and have words outside of them. A browser makes one
 * page of that, with all words in its body. The parser does not, and then finds no text, or only a part of it.
 */
async function openPage(page: string) {
  const { parseHTML } = await import('linkedom');
  const { document } = parseHTML(page);
  const root = document.documentElement;
  const [first, second] = root?.localName === 'html' ? [...root.children].map((element) => element.localName) : [];
  // It finds only a body that comes first or right after the head.
  if ((first === 'body' || (first === 'head' && second === 'body')) && !beside(document, /^html$/) && !beside(root, /^(?:head|body)$/)
    && !(first === 'head' && beside(root.children[0]!, IN_HEAD)) && document.querySelectorAll('html, head, body').length === (first === 'head' ? 3 : 2)) return document;
  // An empty element keeps the place of <html> and <body>, so the parser reads what they say. No sender knows its name, and it holds no quote, as it can stand in a quoted value. Every `>` stays, as it can end something else.
  const mark = `data-${crypto.randomUUID()}`;
  const inside = page.replace(/<(?:!doctype[^<>]*|\/(?:html|body|head)(?:[\s/][^<>]*)?)>/gi, '</x-end>').replace(/<head(?=[\s/>])/gi, '<meta').replace(/<(html|body)(?=[\s/>])/gi, `<meta ${mark}=$1 `);
  const whole = parseHTML(`<html><head></head><body>${inside}</body></html>`).document;
  // Each element is asked once, as a page can be very deep and hold very many of these.
  const asked = new Map<Element, boolean>();
  const inText = (element: Element) => {
    const way: Element[] = [];
    let at: Element | null = element;
    for (; at && !asked.has(at) && !AS_TEXT.test(at.localName); at = at.parentElement) way.push(at);
    const found = at ? asked.get(at) ?? true : false;
    for (const each of way) asked.set(each, found);
    return found;
  };
  for (const element of whole.querySelectorAll('title, meta')) {
    const kind = element.getAttribute(mark);
    if (kind === null) { whole.head.append(element); continue; }
    if (inText(element)) continue;
    // As in a browser: all of them count, and what an earlier one says stays.
    const own = /^html$/i.test(kind) ? whole.documentElement : whole.body;
    for (const { name, value } of [...element.attributes]) if (LOOKS.test(name) && !own.hasAttribute(name)) own.setAttribute(name, value);
    element.remove();
  }
  return whole;
}

/** No more characters than this are read of a web page. */
const MAX_PAGE = 2 * 1024 * 1024;

async function extractHtml(bytes: Uint8Array): Promise<TextResult> {
  const { Readability } = await import('@mozilla/readability');
  const page = new TextDecoder().decode(bytes);
  const document = await openPage(page.slice(0, MAX_PAGE));
  for (const element of document.querySelectorAll('script, style, noscript, iframe, noembed, noframes, object, embed, svg, template, [hidden]:not(html):not(body)')) element.remove();
  const fallback = document.body.textContent ?? '';
  const article = new Readability(document as Document, { maxElemsToParse: 30_000, charThreshold: 100 }).parse();
  return {
    text: (article?.textContent || fallback).trim().slice(0, RAW_MAX_TEXT),
    title: article?.title || document.title || undefined,
    site: article?.siteName ?? undefined,
    date: article?.publishedTime ?? undefined,
    ...(page.length > MAX_PAGE && { chars: 0 }),
  };
}

/** Bound expanded Office archives before passing them to a document parser. Gives the parts it has checked. */
export function checkOfficeZip(bytes: Buffer): Parts {
  const parts: Parts = new Map();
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
  if (count > 2_000) throw new LumenError('data_file_unpacks', 413);
  let remaining = 64 * 1024 * 1024;
  for (let index = 0; index < count; index += 1) {
    if (offset + 46 > end || bytes.readUInt32LE(offset) !== 0x02014b50) throw new LumenError('data_file_invalid');
    const flags = bytes.readUInt16LE(offset + 8);
    const method = bytes.readUInt16LE(offset + 10);
    const compressed = bytes.readUInt32LE(offset + 20);
    const expected = bytes.readUInt32LE(offset + 24);
    const local = bytes.readUInt32LE(offset + 42);
    if (expected > remaining) throw new LumenError('data_file_unpacks', 413);
    if (local + 30 > directory || bytes.readUInt32LE(local) !== 0x04034b50 ||
      flags & 1 || bytes.readUInt16LE(local + 8) !== method || (method !== 0 && method !== 8)) {
      throw new LumenError('data_file_invalid');
    }
    const start = local + 30 + bytes.readUInt16LE(local + 26) + bytes.readUInt16LE(local + 28);
    if (start + compressed > directory) throw new LumenError('data_file_invalid');
    const body = bytes.subarray(start, start + compressed);
    const unpack = () => method === 0 ? body : inflateRawSync(body, { maxOutputLength: Math.max(1, expected) });
    let length: number;
    try {
      length = unpack().length;
    } catch {
      throw new LumenError('data_file_invalid');
    }
    if (length !== expected) throw new LumenError('data_file_invalid');
    remaining -= length;
    parts.set(bytes.toString('utf8', offset + 46, offset + 46 + bytes.readUInt16LE(offset + 28)), unpack);
    offset += 46 + bytes.readUInt16LE(offset + 28) + bytes.readUInt16LE(offset + 30) + bytes.readUInt16LE(offset + 32);
  }
  // One part more than the list claims has not been checked either.
  if (offset !== end) throw new LumenError('data_file_invalid');
  return parts;
}

interface Links { worksheetRels: Record<string, { Type?: string }[] | undefined> }
type Part = (stream: unknown, model: Links, name: string) => Promise<void>;

/**
 * Charts, pictures, comments and tables are parts of their own beside the cells, and nothing here uses them. exceljs looks
 * for them only under the names that Excel gives, and gives up on the whole file when another program wrote it.
 */
function leaveOutParts(reader: object) {
  const parts = reader as Record<string, Part>;
  for (const part of ['Drawing', 'DrawingRels', 'VmlDrawing', 'Media', 'Comment', 'Table']) parts[`_process${part}Entry`] = async () => {};
  const read = parts._processWorksheetRelsEntry!.bind(reader);
  parts._processWorksheetRelsEntry = async (stream, model, sheet) => {
    await read(stream, model, sheet);
    model.worksheetRels[sheet] = model.worksheetRels[sheet]?.filter(({ Type }) => Type?.endsWith('/hyperlink'));
  };
}

/** The sheets of an Excel file with the values of their cells, without what covers whole sheets and could fill the memory. Only for the process that reads documents: a small file can still keep it busy without end. */
export async function openWorkbook(bytes: Buffer) {
  checkOfficeZip(bytes);
  const { Workbook } = await import('exceljs');
  const workbook = new Workbook();
  // exceljs makes one object for every cell these cover, and a rule over a whole sheet covers 17 billion.
  // None of them holds text, so they are left out before anything is expanded.
  Object.defineProperty(workbook.definedNames, 'model', { get: () => [], set() {} });
  leaveOutParts(workbook.xlsx);
  await keepResults();
  await workbook.xlsx.load(new Uint8Array(bytes).buffer, { ignoreNodes: ['cols', 'dataValidations', 'mergeCells', 'drawing', 'picture', 'tableParts'] });
  return workbook;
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
      return { text: paragraphs.join('\n\n'), ...((paragraphs.some(bare) || paragraphs.length < pdf.numPages) && { pages: paragraphs }), ...(paragraphs.length < pdf.numPages && { of: pdf.numPages }) };
    } finally {
      await task.destroy();
    }
  }
  if (mime === DOCX) {
    checkOfficeZip(bytes);
    return { text: await wordText(bytes, RAW_MAX_TEXT) };
  }
  if (mime === XLSX) {
    const workbook = await openWorkbook(bytes);
    const lines: string[] = [];
    let length = 0;
    const left = { sheets: Math.max(0, workbook.worksheets.length - SHEET_LIMITS.sheets), wide: new Set<string>(), cells: 0, end: false };
    for (const sheet of workbook.worksheets.slice(0, SHEET_LIMITS.sheets)) {
      lines.push(sheet.name);
      sheet.eachRow((row) => {
        if (length >= RAW_MAX_TEXT) { left.end = true; return; }
        const cells: string[] = [];
        row.eachCell({ includeEmpty: true }, (cell, column) => {
          if (column > SHEET_LIMITS.columns) {
            if (!left.wide.has(sheet.name) && cellWords(cell)) left.wide.add(sheet.name);
            return;
          }
          const words = cellWords(cell);
          if (words.length > SHEET_LIMITS.cell) left.cells += 1;
          cells.push(words.slice(0, SHEET_LIMITS.cell));
        });
        const line = cells.join('\t'), text = line.slice(0, RAW_MAX_TEXT - length);
        if (text.length < line.length) left.end = true;
        lines.push(text);
        length += text.length + 1;
      });
    }
    // Above the text, where no limit cuts it off.
    const above = sheetsLeft(left), text = lines.join('\n');
    return { text: `${above}${text}`.slice(0, RAW_MAX_TEXT), ...(above && { plain: text.slice(0, RAW_MAX_TEXT) }) };
  }
  if (mime === MAIL) return parseMail(bytes, openPage);
  if (mime === PPTX) return parseSlides(checkOfficeZip(bytes));
  if (mime === ODT) return { text: parseOdt(checkOfficeZip(bytes)) };
  if (mime === ODS) return { text: parseOds(checkOfficeZip(bytes)) };
  if (mime === RTF) return { text: parseRtf(bytes) };
  if (mime === ODP) return { text: parseOdp(checkOfficeZip(bytes)) };
  if (mime === EPUB) return { text: parseEpub(checkOfficeZip(bytes)) };
  if (mime === NOTEBOOK) return { text: parseNotebook(bytes) };
  const language = languageOf(mime);
  if (language) return { text: parseCode(bytes, language) };
  return { text: bytes.toString('utf8').slice(0, RAW_MAX_TEXT) };
}
