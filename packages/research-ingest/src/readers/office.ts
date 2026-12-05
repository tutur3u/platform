import {
  listZip,
  readZipEntry,
  safeMemberName,
  type ZipEntry,
} from '../containers/zip';
import {
  PageBuilder,
  type ChildFile,
  type Reader,
  type ReaderContext,
} from '../types';

/** Decodes the five XML entities and numeric references. No DTD is ever expanded. */
export function decodeXml(text: string): string {
  return text.replace(
    /&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi,
    (match, entity: string) => {
      const lower = entity.toLowerCase();
      if (lower === 'amp') return '&';
      if (lower === 'lt') return '<';
      if (lower === 'gt') return '>';
      if (lower === 'quot') return '"';
      if (lower === 'apos') return "'";
      const code = lower.startsWith('#x')
        ? Number.parseInt(lower.slice(2), 16)
        : Number.parseInt(lower.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : match;
    }
  );
}

class Package {
  private readonly entries: Map<string, ZipEntry>;

  constructor(
    private readonly bytes: Uint8Array,
    private readonly context: ReaderContext
  ) {
    this.entries = new Map(
      listZip(bytes, context.limits).map((entry) => [entry.name, entry])
    );
  }

  names(): string[] {
    return [...this.entries.keys()];
  }

  bytesOf(name: string): Uint8Array | null {
    const entry = this.entries.get(name);
    return entry ? readZipEntry(this.bytes, entry, this.context.limits) : null;
  }

  text(name: string): string | null {
    const data = this.bytesOf(name);
    return data ? new TextDecoder().decode(data) : null;
  }

  /** Embedded images become children so they can be OCRed like any scan. */
  media(prefix: string): ChildFile[] {
    return this.names()
      .filter(
        (name) =>
          name.startsWith(prefix) &&
          /\.(png|jpe?g|gif|tiff?|bmp|webp)$/i.test(name)
      )
      .slice(0, 50)
      .map((name) => ({
        name: safeMemberName(name).name,
        bytes: this.bytesOf(name) as Uint8Array,
      }));
  }
}

function numeric(a: string, b: string): number {
  return (
    Number(/(\d+)\.xml$/.exec(a)?.[1] ?? 0) -
    Number(/(\d+)\.xml$/.exec(b)?.[1] ?? 0)
  );
}

/** Text of each paragraph-like element; tabs and breaks keep their meaning. */
function paragraphs(
  xml: string,
  paragraphTag: string,
  textTag: string
): string[] {
  const out: string[] = [];
  const paragraph = new RegExp(
    `<${paragraphTag}[\\s>][\\s\\S]*?</${paragraphTag}>|<${paragraphTag}/>`,
    'g'
  );
  const run = new RegExp(
    `<${textTag}(?:\\s[^>]*)?>([\\s\\S]*?)</${textTag}>|<(?:w:tab|a:tab|text:tab)\\s*/>|<(?:w:br|a:br|text:line-break)[^>]*/>`,
    'g'
  );
  for (const match of xml.matchAll(paragraph)) {
    let text = '';
    for (const part of match[0].matchAll(run)) {
      if (part[1] !== undefined)
        text += decodeXml(part[1].replace(/<[^>]+>/g, ''));
      else text += part[0].includes('tab') ? '\t' : '\n';
    }
    out.push(text);
  }
  return out;
}

function readDocx(pkg: Package, builder: PageBuilder): ChildFile[] {
  const xml = pkg.text('word/document.xml') ?? '';
  builder.startPage('text');
  for (const block of xml.split(/<w:br [^>]*w:type="page"[^>]*\/>/)) {
    for (const text of paragraphs(block, 'w:p', 'w:t'))
      if (!builder.add(text, 'paragraph')) return [];
    if (!builder.startPage('text')) break;
  }
  return pkg.media('word/media/');
}

function readPptx(pkg: Package, builder: PageBuilder): ChildFile[] {
  const slides = pkg
    .names()
    .filter((name) => /^ppt\/slides\/slide\d+\.xml$/.test(name))
    .sort(numeric);
  for (const [index, name] of slides.entries()) {
    if (!builder.startPage('slide')) break;
    for (const text of paragraphs(pkg.text(name) ?? '', 'a:p', 'a:t'))
      builder.add(text, 'paragraph', { meta: { slide: index + 1 } });
    const notes = pkg.text(`ppt/notesSlides/notesSlide${index + 1}.xml`);
    if (notes)
      for (const text of paragraphs(notes, 'a:p', 'a:t'))
        builder.add(text, 'paragraph', {
          meta: { slide: index + 1, notes: 1 },
        });
  }
  return pkg.media('ppt/media/');
}

function cellValue(cell: string, shared: readonly string[]): string {
  const type = /\st="([^"]+)"/.exec(cell)?.[1];
  if (type === 'inlineStr')
    return (
      paragraphs(cell, 'is', 't').join('') ||
      decodeXml(/<t[^>]*>([\s\S]*?)<\/t>/.exec(cell)?.[1] ?? '')
    );
  const value = decodeXml(/<v>([\s\S]*?)<\/v>/.exec(cell)?.[1] ?? '');
  if (type === 's') return shared[Number(value)] ?? '';
  if (type === 'b') return value === '1' ? 'TRUE' : 'FALSE';
  return value;
}

function readXlsx(pkg: Package, builder: PageBuilder): ChildFile[] {
  const sharedXml = pkg.text('xl/sharedStrings.xml') ?? '';
  const shared = [...sharedXml.matchAll(/<si>([\s\S]*?)<\/si>/g)].map((match) =>
    [...(match[1] ?? '').matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)]
      .map((part) => decodeXml(part[1] ?? ''))
      .join('')
  );
  const workbook = pkg.text('xl/workbook.xml') ?? '';
  const rels = pkg.text('xl/_rels/workbook.xml.rels') ?? '';
  const targets = new Map(
    [...rels.matchAll(/<Relationship\b[^>]*>/g)].map((match) => [
      /Id="([^"]+)"/.exec(match[0])?.[1] ?? '',
      (/Target="([^"]+)"/.exec(match[0])?.[1] ?? '').replace(
        /^\/?(xl\/)?/,
        'xl/'
      ),
    ])
  );
  const sheets = [...workbook.matchAll(/<sheet\b[^>]*>/g)].map((match) => ({
    name: decodeXml(/name="([^"]*)"/.exec(match[0])?.[1] ?? 'Sheet'),
    path: targets.get(/r:id="([^"]+)"/.exec(match[0])?.[1] ?? '') ?? '',
  }));
  for (const sheet of sheets) {
    if (!builder.startPage('table')) break;
    builder.add(`Sheet: ${sheet.name}`, 'header', {
      meta: { sheet: sheet.name },
    });
    const xml = pkg.text(sheet.path) ?? '';
    for (const row of xml.matchAll(/<row\b([^>]*)>([\s\S]*?)<\/row>/g)) {
      const number = Number(/\sr="(\d+)"/.exec(row[1] ?? '')?.[1] ?? 0);
      const cells = [
        ...(row[2] ?? '').matchAll(/<c\b[^>]*\/>|<c\b[^>]*>[\s\S]*?<\/c>/g),
      ].map((cell) => cellValue(cell[0], shared));
      if (
        !builder.add(cells.join(' | '), 'row', {
          meta: { sheet: sheet.name, row: number },
        })
      )
        return [];
    }
  }
  return pkg.media('xl/media/');
}

function readOdf(pkg: Package, builder: PageBuilder): ChildFile[] {
  const xml = pkg.text('content.xml') ?? '';
  builder.startPage('text');
  const tabs = xml
    .replace(/<text:tab\s*\/>/g, '\t')
    .replace(/<text:line-break\s*\/>/g, '\n');
  for (const match of tabs.matchAll(
    /<text:(p|h)\b[^>]*>([\s\S]*?)<\/text:\1>/g
  )) {
    if (
      !builder.add(
        decodeXml((match[2] ?? '').replace(/<[^>]+>/g, '')),
        'paragraph'
      )
    )
      break;
  }
  return pkg.media('Pictures/');
}

/** Office Open XML (docx, xlsx, pptx) and OpenDocument, with bounded zip extraction. */
export const readOfficeOpenXml: Reader = async (bytes, context) => {
  const pkg = new Package(bytes, context);
  const builder = new PageBuilder(context.fileId, context.limits);
  const format = context.detected.format;
  const children =
    format === 'docx'
      ? readDocx(pkg, builder)
      : format === 'pptx'
        ? readPptx(pkg, builder)
        : format === 'xlsx'
          ? readXlsx(pkg, builder)
          : readOdf(pkg, builder);
  const result = builder.finish(children);
  // A trailing empty page comes from the docx page-break split.
  while (result.pages.length > 1 && result.pages.at(-1)?.status === 'empty')
    result.pages.pop();
  return result;
};
