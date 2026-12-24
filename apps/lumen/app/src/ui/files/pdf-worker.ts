import { limitMemory, listen, nextAnswer, openPdf, type Pdf, reasonOf } from './pdf-core';
import type { PdfReply, PdfRequest } from './pdf-limits';
import { limitValues } from './pdf-values';

// This worker gets the bytes of one file and gives back drawn pages and places. It has no page, no session key, and by the
// rules it is sent with no way to the network. The page ends it when an answer takes too long.
limitMemory();
limitValues();
listen();
let pdf: Pdf | undefined;

async function answer(request: PdfRequest): Promise<[unknown, Transferable[]]> {
  nextAnswer();
  if (request.op === 'open') {
    pdf = await openPdf(new Uint8Array(request.bytes));
    return [{ total: pdf.total, sizes: await pdf.sizes() }, []];
  }
  if (!pdf) throw new Error('Nothing is open');
  if (request.op === 'find') return [{ places: await pdf.find(request.page, request.query) }, []];
  const { canvas, left } = await pdf.draw(request.page, request.width);
  const picture = canvas.transferToImageBitmap();
  return [{ picture, left }, [picture]];
}

let turn = Promise.resolve();
self.onmessage = ({ data: { id, request } }: MessageEvent<{ id: number; request: PdfRequest }>) => {
  const reply = (answer: Omit<PdfReply, 'id' | 'text'>, moved: Transferable[] = []) => (self as unknown as Worker).postMessage({ id, ...answer, text: pdf?.text() } satisfies PdfReply, moved);
  turn = turn.then(async () => {
    try {
      const [value, moved] = await answer(request);
      reply({ value }, moved);
    } catch (error) {
      reply({ error: reasonOf(error) });
    }
  });
};
