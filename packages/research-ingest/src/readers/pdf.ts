import { encodePng } from '@tuturuuu/research-generator';
import { PageBuilder, type Reader } from '../types';
import { recognizePage } from './media';

interface TextItem {
  str: string;
  hasEOL: boolean;
  transform: number[];
  width: number;
  height: number;
}

interface PdfImage {
  width: number;
  height: number;
  kind: number;
  data?: Uint8Array | Uint8ClampedArray;
}

/** Pages with fewer non-space characters than this are treated as scans. */
const scannedThreshold = 8;

function clamp(value: number): number {
  return Math.min(1, Math.max(0, value));
}

/** Converts pdf.js image data (1-bit gray, RGB or RGBA) to an 8-bit gray PNG. */
function imageToPng(image: PdfImage): Uint8Array | null {
  const { width, height, kind, data } = image;
  if (!data || width <= 0 || height <= 0 || width * height > 40_000_000)
    return null;
  const pixels = new Uint8Array(width * height);
  if (kind === 1) {
    const rowBytes = Math.ceil(width / 8);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const bit = ((data[y * rowBytes + (x >> 3)] ?? 0) >> (7 - (x & 7))) & 1;
        pixels[y * width + x] = bit ? 255 : 0;
      }
    }
  } else {
    const channels = kind === 3 ? 4 : 3;
    for (let index = 0; index < pixels.length; index++) {
      const r = data[index * channels] ?? 0;
      const g = data[index * channels + 1] ?? 0;
      const b = data[index * channels + 2] ?? 0;
      pixels[index] = Math.round((r * 299 + g * 587 + b * 114) / 1000);
    }
  }
  return encodePng({ width, height, pixels });
}

async function largestImage(
  pdfjs: typeof import('pdfjs-dist/legacy/build/pdf.mjs'),
  page: any
): Promise<PdfImage | null> {
  const operators = await page.getOperatorList();
  let best: PdfImage | null = null;
  for (let index = 0; index < operators.fnArray.length; index++) {
    const fn = operators.fnArray[index];
    let image: PdfImage | null = null;
    if (fn === pdfjs.OPS.paintImageXObject) {
      const name = operators.argsArray[index]?.[0];
      image = await new Promise<PdfImage | null>((resolve) => {
        try {
          page.objs.get(name, (value: PdfImage) => resolve(value ?? null));
        } catch {
          resolve(null);
        }
      });
    } else if (fn === pdfjs.OPS.paintInlineImageXObject)
      image = operators.argsArray[index]?.[0] ?? null;
    if (
      image &&
      (!best || image.width * image.height > best.width * best.height)
    )
      best = image;
  }
  return best;
}

/**
 * PDF: the text layer line by line with page-relative bounding boxes. Pages
 * without a text layer are scans; their largest image goes to OCR.
 */
export const readPdf: Reader = async (bytes, context) => {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const task = pdfjs.getDocument({
    data: bytes.slice(),
    disableFontFace: true,
    useSystemFonts: false,
    enableXfa: false,
    stopAtErrors: false,
    maxImageSize: 40_000_000,
    isOffscreenCanvasSupported: false,
    isImageDecoderSupported: false,
    verbosity: 0,
  });
  const document = await task.promise;
  const builder = new PageBuilder(context.fileId, context.limits);
  const warnings: string[] = [];
  const budget = { modelPages: 0 };
  try {
    if (document.numPages > context.limits.maxPagesPerDocument)
      builder.truncated = true;
    const pageCount = Math.min(
      document.numPages,
      context.limits.maxPagesPerDocument
    );
    for (let number = 1; number <= pageCount; number++) {
      const page = await document.getPage(number);
      const viewport = page.getViewport({ scale: 1 });
      const content = await page.getTextContent();
      const items = (content.items as unknown[]).filter(
        (item): item is TextItem =>
          typeof item === 'object' && item !== null && 'str' in item
      );
      const characters = items.reduce(
        (sum, item) => sum + item.str.replace(/\s/g, '').length,
        0
      );
      if (characters >= scannedThreshold) {
        builder.startPage('text-layer');
        let line = '';
        let box: [number, number, number, number] | null = null;
        const flush = () => {
          if (line.trim() !== '' && box) {
            const [x0, y0, x1, y1] = box;
            builder.add(line, 'line', {
              bbox: {
                x: clamp(x0 / viewport.width),
                y: clamp(1 - y1 / viewport.height),
                w: clamp((x1 - x0) / viewport.width),
                h: clamp((y1 - y0) / viewport.height),
              },
            });
          }
          line = '';
          box = null;
        };
        for (const item of items) {
          line += item.str;
          const x = item.transform[4] ?? 0;
          const y = item.transform[5] ?? 0;
          const height = item.height || Math.abs(item.transform[3] ?? 0);
          box = box
            ? [
                Math.min(box[0], x),
                Math.min(box[1], y),
                Math.max(box[2], x + item.width),
                Math.max(box[3], y + height),
              ]
            : [x, y, x + item.width, y + height];
          if (item.hasEOL) flush();
        }
        flush();
      } else {
        builder.startPage('ocr');
        const image = await largestImage(pdfjs, page);
        const png = image ? imageToPng(image) : null;
        if (!png) {
          builder.setStatus('empty');
        } else {
          await recognizePage(
            builder,
            context,
            budget,
            {
              bytes: png,
              mediaType: 'image/png',
              filename: `${context.name}#page=${number}`,
            },
            warnings
          );
        }
      }
      page.cleanup();
    }
  } finally {
    await task.destroy();
  }
  return builder.finish([], warnings);
};
