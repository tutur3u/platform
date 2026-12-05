import { zlibSync } from 'fflate';
import type { GrayImage } from './raster';

export type PdfPage =
  | { kind: 'text'; lines: readonly string[] }
  | { kind: 'image'; image: GrayImage };

const pageWidth = 612;
const pageHeight = 792;
const fontSize = 10;
const leading = 14;

function ascii(text: string): Uint8Array {
  const out = new Uint8Array(text.length);
  for (let index = 0; index < text.length; index++)
    out[index] = text.charCodeAt(index) & 0xff;
  return out;
}

function hexText(text: string): string {
  let out = '';
  for (let index = 0; index < text.length; index++) {
    out += text.charCodeAt(index).toString(16).padStart(4, '0');
  }
  return out;
}

function toUnicodeCMap(highBytes: readonly number[]): string {
  const ranges = highBytes.map((high) => {
    const hex = high.toString(16).padStart(2, '0');
    return `<${hex}00> <${hex}ff> <${hex}00>`;
  });
  const blocks: string[] = [];
  for (let index = 0; index < ranges.length; index += 100) {
    const slice = ranges.slice(index, index + 100);
    blocks.push(
      `${slice.length} beginbfrange\n${slice.join('\n')}\nendbfrange`
    );
  }
  return [
    '/CIDInit /ProcSet findresource begin',
    '12 dict begin',
    'begincmap',
    '/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def',
    '/CMapName /Adobe-Identity-UCS def',
    '/CMapType 2 def',
    '1 begincodespacerange',
    '<0000> <ffff>',
    'endcodespacerange',
    ...blocks,
    'endcmap',
    'CMapName currentdict /CMap defineresource pop',
    'end',
    'end',
  ].join('\n');
}

/**
 * Writes a minimal deterministic PDF. Text pages carry a real text layer whose
 * ToUnicode map round-trips Vietnamese; image pages hold one grayscale scan and
 * no text, like a scanned document.
 */
export function writePdf(pages: readonly PdfPage[]): Uint8Array {
  const objects: (Uint8Array | string)[] = [];
  const add = (body: Uint8Array | string) => {
    objects.push(body);
    return objects.length;
  };
  const stream = (dictionary: string, data: Uint8Array) => {
    const head = ascii(`<< ${dictionary} /Length ${data.length} >>\nstream\n`);
    const tail = ascii('\nendstream');
    const out = new Uint8Array(head.length + data.length + tail.length);
    out.set(head);
    out.set(data, head.length);
    out.set(tail, head.length + data.length);
    return out;
  };

  const highBytes = new Set<number>([0]);
  for (const page of pages) {
    if (page.kind !== 'text') continue;
    for (const line of page.lines) {
      for (let index = 0; index < line.length; index++)
        highBytes.add(line.charCodeAt(index) >> 8);
    }
  }

  const catalog = add('');
  const pagesId = add('');
  const toUnicode = add(
    stream('', ascii(toUnicodeCMap([...highBytes].sort((a, b) => a - b))))
  );
  const descendant = add(
    '<< /Type /Font /Subtype /CIDFontType2 /BaseFont /Helvetica /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> /DW 520 /CIDToGIDMap /Identity >>'
  );
  const font = add(
    `<< /Type /Font /Subtype /Type0 /BaseFont /Helvetica /Encoding /Identity-H /DescendantFonts [${descendant} 0 R] /ToUnicode ${toUnicode} 0 R >>`
  );

  const kids: number[] = [];
  for (const page of pages) {
    let content: string;
    let resources: string;
    if (page.kind === 'text') {
      const ops = [
        'BT',
        `/F1 ${fontSize} Tf`,
        `${leading} TL`,
        `50 ${pageHeight - 60} Td`,
      ];
      for (const line of page.lines) ops.push(`<${hexText(line)}> Tj T*`);
      ops.push('ET');
      content = ops.join('\n');
      resources = `<< /Font << /F1 ${font} 0 R >> >>`;
    } else {
      const { width, height, pixels } = page.image;
      const image = add(
        stream(
          `/Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode`,
          zlibSync(pixels, { level: 6 })
        )
      );
      const fit = Math.min(
        (pageWidth - 72) / width,
        (pageHeight - 72) / height,
        1
      );
      const drawWidth = (width * fit).toFixed(2);
      const drawHeight = (height * fit).toFixed(2);
      content = `q ${drawWidth} 0 0 ${drawHeight} 36 ${(pageHeight - 36 - height * fit).toFixed(2)} cm /Im1 Do Q`;
      resources = `<< /XObject << /Im1 ${image} 0 R >> >>`;
    }
    const contents = add(stream('', ascii(content)));
    kids.push(
      add(
        `<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${pageWidth} ${pageHeight}] /Resources ${resources} /Contents ${contents} 0 R >>`
      )
    );
  }
  objects[catalog - 1] = `<< /Type /Catalog /Pages ${pagesId} 0 R >>`;
  objects[pagesId - 1] =
    `<< /Type /Pages /Kids [${kids.map((id) => `${id} 0 R`).join(' ')}] /Count ${kids.length} >>`;

  const chunks: Uint8Array[] = [ascii('%PDF-1.7\n%âãÏÓ\n')];
  let length = chunks[0]?.length ?? 0;
  const offsets: number[] = [];
  objects.forEach((body, index) => {
    offsets.push(length);
    const bytes = typeof body === 'string' ? ascii(body) : body;
    const parts = [ascii(`${index + 1} 0 obj\n`), bytes, ascii('\nendobj\n')];
    for (const part of parts) {
      chunks.push(part);
      length += part.length;
    }
  });
  const xref = [
    'xref',
    `0 ${objects.length + 1}`,
    '0000000000 65535 f ',
    ...offsets.map((offset) => `${String(offset).padStart(10, '0')} 00000 n `),
    'trailer',
    `<< /Size ${objects.length + 1} /Root ${catalog} 0 R >>`,
    'startxref',
    String(length),
    '%%EOF\n',
  ].join('\n');
  chunks.push(ascii(`${xref}`));
  const out = new Uint8Array(
    chunks.reduce((sum, part) => sum + part.length, 0)
  );
  let offset = 0;
  for (const part of chunks) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

/** Wraps text into lines of at most `width` characters, breaking only at spaces. */
export function wrap(text: string, width = 90): string[] {
  const lines: string[] = [];
  let current = '';
  for (const word of text.split(' ')) {
    if (current && current.length + 1 + word.length > width) {
      lines.push(current);
      current = word;
    } else current = current ? `${current} ${word}` : word;
  }
  if (current) lines.push(current);
  return lines;
}
