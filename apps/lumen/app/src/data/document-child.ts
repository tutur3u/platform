// First of all, as in `cli.ts`: from a checkout this file is a program of its own.
import '../net/offline';
import { LumenError } from '../errors';
import { standalone } from '../standalone';
import { countdown } from './awake';
import { parseDocument } from './document-parse';
import { readTable } from '../previews/read-table';
import { pdfFacts } from './pdf-facts';
import { smallPicture } from './small-picture';
import { readWord } from './word-view';

/** Ends this process at its limits, or when Lumen (`parent`) is gone. A document keeps the main thread busy, so another one watches it. */
export function watchDocument(ms: number, bytes: number, parent: number) {
  const source = `const left = (${countdown})(${ms});
    const alone = () => { try { process.kill(${parent}, 0); return false; } catch (error) { return error.code === 'ESRCH'; } };
    setInterval(() => { if (left() <= 0 || alone() || process.memoryUsage.rss() > ${bytes}) process.kill(process.pid, 'SIGKILL'); }, 20);
    postMessage('ready');`;
  const watcher = new Worker(URL.createObjectURL(new Blob([source], { type: 'text/javascript' })));
  return new Promise<Worker>((resolve, reject) => { watcher.onmessage = () => resolve(watcher); watcher.onerror = reject; });
}

/** Reads one file from the input and writes its text, its table, a small copy of a picture, or what a preview draws, to the output. See `readApart`. */
export async function readDocument([what = '', ms, bytes, parent]: string[], input?: () => Promise<Buffer>) {
  // The output is the answer, and what a parser has to say about a file is private.
  console.log = console.info = console.warn = console.error = () => {};
  await watchDocument(Number(ms), Number(bytes), Number(parent));
  const file = input ? await input() : Buffer.from(await Bun.stdin.arrayBuffer());
  const side = /^picture:(\d{2,4})$/.exec(what)?.[1];
  const table = /^table:(csv|xlsx)$/.exec(what)?.[1] as 'csv' | 'xlsx' | undefined;
  const answer = await (side ? smallPicture(file, Number(side)) : table ? readTable(file, table) : what === 'pdf-facts' ? pdfFacts(file) : what === 'view:word' ? readWord(file) : parseDocument(file, what))
    .catch((error) => ({ error: error instanceof LumenError ? error.code : 'data_file_invalid' }));
  await Bun.write(Bun.stdout, JSON.stringify(answer));
  process.exit(0);
}

// The built app has one entry point, so there `cli.ts` calls this.
if (!standalone && import.meta.main) await readDocument(process.argv.slice(2));
