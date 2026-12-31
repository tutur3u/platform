import { workerEnvironment } from '../desktop/verified';
import { existsSync, readFileSync } from 'node:fs';
import { LumenError } from '../errors';
import { installedProgram } from '../system-programs';
import { awakeTimeout } from './awake';
import { READY_PICTURE } from './ready-picture';
import { VISION_SCRIPT } from './vision-script';

const OSASCRIPT = '/usr/bin/osascript';
const SANDBOX = '/usr/bin/sandbox-exec';

/** Only time was missing. The next try can succeed, so nothing is said about the file yet. */
export const LATE = 'data_media_late';
/** The reader did not start behind its wall, so nothing was read. Lumen tries again later by itself. */
export const UNREADY = 'data_media_unready';

/** The program on this computer that reads the words in pictures, or undefined when there is none. */
export const pictureReader = () => workerEnvironment() ? undefined : process.platform === 'darwin' && existsSync(OSASCRIPT) ? 'Apple Vision' : installedProgram('tesseract') ? 'Tesseract' : undefined;

/** Minimal: the programs get nothing of Lumen's environment, which can hold keys. The last one says where macOS keeps what it prepared. */
const environment = () => Object.fromEntries(['TMPDIR', 'TEMP', 'TMP', 'SystemRoot', 'PATH', 'TESSDATA_PREFIX', 'CFFIXED_USER_HOME'].flatMap((key) => process.env[key] ? [[key, process.env[key]]] : []));

async function memoryOf(pid: number) {
  const ps = Bun.spawn(['/bin/ps', '-o', 'rss=', '-p', String(pid)], { env: {}, stdin: 'ignore', stdout: 'pipe', stderr: 'ignore' });
  return Number(await new Response(ps.stdout).text()) * 1024;
}

/**
 * On Linux, what a program used at most also counts what the one that started it had used until then. Up to there, and a little
 * above because both are only roughly counted, the number says nothing about the program itself. 0 where it counts only its own.
 */
function countedBefore() {
  if (process.platform !== 'linux') return 0;
  try { return Number(/^VmHWM:\s+(\d+) kB$/m.exec(readFileSync('/proc/self/status', 'utf8'))?.[1] ?? 0) * 1024 + 64 * 1024 * 1024; } catch { return 0; }
}

/** Runs one program on the bytes of a file. What it wrote is given back also when it had to be ended; `ended` says by which limit. */
export async function run(command: string[], bytes: Uint8Array, signal: AbortSignal | undefined, limits: { ms: number; bytes: number }) {
  signal?.throwIfAborted();
  if (workerEnvironment()) throw new LumenError(UNREADY);
  const child = Bun.spawn(command, { stdin: bytes, stdout: 'pipe', stderr: 'ignore', env: environment(), windowsHide: true });
  const before = countedBefore();
  let ended: 'time' | 'memory' | undefined;
  const end = (why?: typeof ended) => { if (child.exitCode === null) { ended ??= why; child.kill('SIGKILL'); } };
  const cancel = () => end();
  const stop = awakeTimeout(() => end('time'), limits.ms);
  signal?.addEventListener('abort', cancel, { once: true });
  const look = () => void memoryOf(child.pid).then((used) => { if (used > limits.bytes) end('memory'); }, () => {});
  const guard = process.platform === 'win32' ? undefined : setInterval(look, 250);
  if (guard) look();
  try {
    const output = await new Response(child.stdout).text();
    const code = await child.exited;
    signal?.throwIfAborted();
    // The most it ever used, also when it was done before anybody could look.
    if ((child.resourceUsage()?.maxRSS ?? 0) > Math.max(limits.bytes, before)) ended ??= 'memory';
    return { output: ended === 'memory' ? '' : output, ended, failed: code !== 0 };
  } finally {
    stop();
    clearInterval(guard);
    signal?.removeEventListener('abort', cancel);
  }
}

/**
 * No network, no other program, and no file written. Every file is read behind this wall and never without it. The rule is read
 * from the top down, and the last line that fits counts. The two programs are named, because sandbox-exec itself turns into the reader.
 */
const ALONE = `(version 1)(allow default)(deny network*)(deny process-exec*)(allow process-exec (literal "${OSASCRIPT}"))(deny process-fork)`;
export const CLOSED = `${ALONE}(deny file-write*)(allow file-write* (literal "/dev/null"))`;
const vision = (wall: string, kind: 'picture' | 'pdf', side: number, pages: readonly number[]) =>
  [SANDBOX, '-p', wall, OSASCRIPT, '-l', 'JavaScript', '-e', VISION_SCRIPT, kind, String(side), pages.join(',')];

/** Reads with Apple's Vision. What comes back is one line of JSON for each page. */
export const see = (bytes: Uint8Array, kind: 'picture' | 'pdf', pages: readonly number[], signal: AbortSignal | undefined, limits: { ms: number; bytes: number; side: number }) =>
  run(vision(CLOSED, kind, limits.side, pages), bytes, signal, limits);

/** After it is installed or updated, macOS prepares its models at the first use. That takes about half a minute, on a busy or old Mac longer. */
const PREPARING = { ms: 180_000, bytes: 2 * 1024 * 1024 * 1024 };
/** After a failure the reader is left alone for this long. */
export const REST = { ms: 10 * 60_000 };
let ready: Promise<void> | undefined;
let done = false;
let since: number | undefined;
let failed: number | undefined;
let stop = new AbortController();

/** Whether the reader did not start behind its wall a short while ago. Then nothing is read, and it is not tried for each file. */
export const readerFailed = () => failed !== undefined && performance.now() - failed < REST.ms;
export const readerIsReady = () => done;

/**
 * Makes sure, with a picture of Lumen's own, that the reader works behind its wall, before any other file gets there. Whoever
 * needs the reader calls this first. Behind the wall macOS cannot keep what it prepares, and reads nothing before that is
 * there. Only then, and only for this one picture, file writing is open. What macOS did before its time was over stays, so
 * the next try is shorter.
 */
export function prepareReader(): Promise<void> {
  if (pictureReader() !== 'Apple Vision') return Promise.resolve();
  if (ready) return ready;
  if (readerFailed()) return Promise.reject(new LumenError(UNREADY));
  const { signal } = stop = new AbortController();
  since = performance.now();
  const picture = Buffer.from(READY_PICTURE, 'base64');
  const reads = async (wall: string) => {
    try {
      const { output, ended } = await run(vision(wall, 'picture', 1_000, [1]), picture, signal, PREPARING);
      if (ended === 'time') throw new LumenError(LATE);
      return output.includes('"lines"');
    } catch (error) {
      if (signal.aborted || error instanceof LumenError) throw error;
      return false;
    }
  };
  const mine = ready = (async () => {
    // It can fail once for a passing reason, so it is asked a second time.
    for (let tries = 0; tries < 2; tries += 1) {
      if (await reads(CLOSED) || (await reads(ALONE) && await reads(CLOSED))) { done = true; failed = undefined; return; }
    }
    failed = performance.now();
    throw new LumenError(UNREADY);
  })().finally(() => { since = undefined; });
  mine.catch(() => { if (ready === mine) ready = undefined; });
  return mine;
}
/** Whether it takes long enough to be worth a word. */
export const preparingReader = () => since !== undefined && performance.now() - since > 1_000;
export const stopPreparing = () => stop.abort();

/** Waits until the reader is ready, or until nobody waits any more. With `anew`, macOS may have cleared away what it had prepared. */
export async function readerReady(signal?: AbortSignal, anew = false) {
  signal?.throwIfAborted();
  if (anew && since === undefined) { ready = undefined; done = false; }
  let leave = () => {};
  try {
    await Promise.race([prepareReader(), new Promise((_, reject) => { leave = () => reject(signal!.reason); signal?.addEventListener('abort', leave, { once: true }); })]);
  } finally { signal?.removeEventListener('abort', leave); }
}
