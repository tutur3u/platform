import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pdfFile, stream } from './pdf-files';

/** A note about an invented village meeting, in Vietnamese with one English line. */
export const note = readFileSync(join(import.meta.dir, 'fixtures', 'vietnamese-note.jpg'));
/** A sheet of paper laid on a page of a PDF, as a scanner does it. */
export const sheet = 'q 612 0 0 344 0 400 cm /Im1 Do Q';
export const scan = (pages: string[]) => pdfFile({ pages, resources: '/XObject << /Im1 30 0 R >>', objects: { 30: stream('/Type /XObject /Subtype /Image /Width 864 /Height 504 /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /DCTDecode', note) } });

const ps = async (...args: string[]) => await new Response(Bun.spawn(['/bin/ps', ...args], { stdout: 'pipe', stderr: 'ignore' }).stdout).text();
/** The programs that read pictures on this Mac at this moment. */
export const readers = async () => (await ps('-axo', 'pid=,ppid=,comm=')).split('\n').map((line) => line.trim().split(/\s+/))
  .filter(([, , name]) => name?.endsWith('osascript')).map(([pid, parent]) => ({ pid: Number(pid), parent: Number(parent) }));

/** Notes with which longest side each reader of a process was started, in their order. Lumen's own picture has 1000, a file 3000. */
export function watchReaders(parent: number) {
  const sides = new Map<number, string>();
  let over = false;
  const done = (async () => {
    while (!over) {
      for (const { pid } of (await readers()).filter((one) => one.parent === parent && !sides.has(one.pid))) {
        const side = /(?:picture|pdf) (\d+) [\d,]+\s*$/.exec(await ps('-ww', '-o', 'args=', '-p', String(pid)))?.[1];
        if (side) sides.set(pid, side);
      }
      await Bun.sleep(10);
    }
  })();
  return { sides: () => [...sides.values()], stop: async () => { over = true; await done; return [...sides.values()]; } };
}
