import { deflateSync } from 'node:zlib';

interface Parts {
  /** What each page draws, as PDF operators. */
  pages?: string[];
  box?: string;
  /** More objects, from number 20 on, and entries for the catalog, each page and its resources. */
  objects?: Record<number, string | Buffer>;
  catalog?: string;
  page?: string;
  resources?: string;
  trailer?: string;
}
export const says = (text: string, x = 72, y = 700, size = 14) => `BT /F1 ${size} Tf ${x} ${y} Td (${text}) Tj ET`;

/** An invented PDF, written by hand, so that a test can put anything into it. */
export function pdfFile({ pages = [says('Hello')], box = '0 0 612 792', objects = {}, catalog = '', page = '', resources = '', trailer = '' }: Parts = {}) {
  const all = new Map<number, string | Buffer>([
    [1, `<< /Type /Catalog /Pages 2 0 R ${catalog} >>`], [3, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'],
    [2, `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, at) => `${100 + 2 * at} 0 R`).join(' ')}] >>`],
  ]);
  pages.forEach((text, at) => {
    all.set(100 + 2 * at, `<< /Type /Page /Parent 2 0 R /MediaBox [${box}] /Resources << /Font << /F1 3 0 R >> ${resources} >> /Contents ${101 + 2 * at} 0 R ${page} >>`);
    all.set(101 + 2 * at, stream('', Buffer.from(text, 'latin1')));
  });
  for (const [id, body] of Object.entries(objects)) all.set(Number(id), body);
  const parts: Buffer[] = [Buffer.from('%PDF-1.7\n')];
  const at = new Map<number, number>();
  let length = parts[0]!.length;
  const add = (piece: string | Buffer) => { const bytes = Buffer.from(piece as string); parts.push(bytes); length += bytes.length; };
  const ids = [...all.keys()].sort((a, b) => a - b);
  for (const id of ids) { at.set(id, length); add(`${id} 0 obj\n`); add(all.get(id)!); add('\nendobj\n'); }
  const start = length;
  add(`xref\n${ids.map((id) => `${id} 1\n${String(at.get(id)).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${ids.at(-1)! + 1} /Root 1 0 R ${trailer} >>\nstartxref\n${start}\n%%EOF\n`);
  return Buffer.concat(parts);
}
export function stream(entries: string, body: Buffer) {
  return Buffer.concat([Buffer.from(`<< /Length ${body.length} ${entries} >>\nstream\n`), body, Buffer.from('\nendstream')]);
}
/** A few kilobytes that unpack to this many bytes. */
export const packed = (size: number, fill = 32) => deflateSync(Buffer.alloc(size, fill));

/** Everything a PDF can use to do something or reach something: scripts, links, a program, another file, a form that is sent. */
export const busyPdf = (address: string) => pdfFile({
  pages: [says('Busy file')],
  catalog: `/OpenAction 20 0 R /AA << /WC 20 0 R >> /Names << /JavaScript << /Names [(a) 20 0 R] >> >> /AcroForm << /Fields [22 0 R] /NeedAppearances true >>`,
  page: '/Annots [21 0 R 22 0 R 23 0 R 24 0 R] /AA << /O 20 0 R >>',
  objects: {
    20: `<< /S /JavaScript /JS (app.launchURL\\("${address}/script"\\); this.submitForm\\("${address}/form"\\); fetch\\("${address}/fetch"\\)) >>`,
    21: `<< /Type /Annot /Subtype /Link /Rect [0 0 612 792] /A << /S /URI /URI (${address}/link) >> >>`,
    22: `<< /Type /Annot /Subtype /Widget /FT /Btn /T (go) /Rect [10 10 90 40] /A << /S /SubmitForm /F << /FS /URL /F (${address}/submit) >> >> >>`,
    23: `<< /Type /Annot /Subtype /Link /Rect [0 0 50 50] /A << /S /Launch /F (/bin/sh) >> >>`,
    24: `<< /Type /Annot /Subtype /Screen /Rect [0 0 50 50] /A << /S /GoToR /F << /FS /URL /F (${address}/other.pdf) >> /D [0 /Fit] >> >>`,
  },
});
