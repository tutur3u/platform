import { LumenError } from '../errors';
import { standalone } from '../standalone';
import { countdown } from './awake';
import { parseDocument } from './document-parse';

/** Ends this process at its limits, or when Lumen (`parent`) is gone. A document keeps the main thread busy, so another one watches it. */
function watch(ms: number, bytes: number, parent: number) {
  const source = `const left = (${countdown})(${ms});
    const alone = () => { try { process.kill(${parent}, 0); return false; } catch (error) { return error.code === 'ESRCH'; } };
    setInterval(() => { if (left() <= 0 || alone() || process.memoryUsage.rss() > ${bytes}) process.kill(process.pid, 'SIGKILL'); }, 20);
    postMessage('ready');`;
  const watcher = new Worker(URL.createObjectURL(new Blob([source], { type: 'text/javascript' })));
  return new Promise((resolve, reject) => { watcher.onmessage = resolve; watcher.onerror = reject; });
}

/** Reads one document from the input and writes its text to the output. See `extractDocument`. */
export async function readDocument([mime = '', ms, bytes, parent]: string[]) {
  // The output is the answer, and what a parser has to say about a file is private.
  console.log = console.info = console.warn = console.error = () => {};
  await watch(Number(ms), Number(bytes), Number(parent));
  const answer = await parseDocument(Buffer.from(await Bun.stdin.arrayBuffer()), mime)
    .catch((error) => ({ error: error instanceof LumenError ? error.code : 'data_file_invalid' }));
  await Bun.write(Bun.stdout, JSON.stringify(answer));
  process.exit(0);
}

// The built app has one entry point, so there `cli.ts` calls this.
if (!standalone && import.meta.main) await readDocument(process.argv.slice(2));
