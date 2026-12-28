import { type BoothsAnswer, readBooths } from '../../shared/worlds/booths.ts';
import { APP_ORIGIN } from '../config.ts';
import type { OwnTable } from '../pages/own-calls.ts';

/** Public, the same for everybody, and only ever read. */
export const BOOTHS_URL = `${APP_ORIGIN}/api/v1/worlds/edufest/booths`;
/** The server keeps no more than 512 KiB of booths. */
const MOST_BYTES = 600 * 1_024;
const PATIENCE = 15_000;
/** However often a page asks, the server is asked again only after this. */
const REST = 2_000;

export type Fetch = (
  address: string,
  options: RequestInit
) => Promise<Response>;

/** The text of an answer, or null as soon as it is too long. */
async function textOf(
  answer: Response,
  signal: AbortSignal
): Promise<string | null> {
  const reader = answer.body?.getReader();
  if (!reader) return null;
  const stop = () => void reader.cancel().catch(() => {});
  signal.addEventListener('abort', stop, { once: true });
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let [text, size] = ['', 0];
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return text + decoder.decode();
    size += value.byteLength;
    if (size > MOST_BYTES) {
      stop();
      return null;
    }
    text += decoder.decode(value, { stream: true });
  }
}

/**
 * Asks once. No cookie and no name goes along, and it follows no other address.
 * After `patience` it is over, also when the answer stops halfway without an end.
 */
export async function fetchBooths(
  fetch: Fetch,
  patience = PATIENCE
): Promise<BoothsAnswer> {
  const over = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<BoothsAnswer>((resolve) => {
    timer = setTimeout(() => {
      resolve({ state: 'offline' });
      over.abort();
    }, patience);
  });
  try {
    return await Promise.race([askOnce(fetch, over.signal), late]);
  } finally {
    clearTimeout(timer);
  }
}

async function askOnce(
  fetch: Fetch,
  signal: AbortSignal
): Promise<BoothsAnswer> {
  let answer: Response;
  try {
    answer = await fetch(BOOTHS_URL, {
      method: 'GET',
      headers: { accept: 'application/json' },
      cache: 'no-store',
      credentials: 'omit',
      redirect: 'error',
      signal,
    });
  } catch {
    return { state: 'offline' };
  }
  const drop = (state: 'none' | 'failed'): BoothsAnswer => {
    void answer.body?.cancel().catch(() => {});
    return { state };
  };
  if (answer.status === 404) return drop('none');
  const type = answer.headers.get('content-type') ?? '';
  if (answer.status !== 200 || !/^application\/json\b/i.test(type))
    return drop('failed');
  let given: unknown;
  try {
    const text = await textOf(answer, signal);
    given = text === null ? null : JSON.parse(text);
  } catch (error) {
    // The connection may also end in the middle of the list.
    const isBroken = !(error instanceof SyntaxError) && !isCoding(error);
    return { state: isBroken ? 'offline' : 'failed' };
  }
  if (typeof given !== 'object' || given === null) return { state: 'failed' };
  const { revision, booths } = given as Record<string, unknown>;
  const read = readBooths(booths);
  return Number.isSafeInteger(revision) && Number(revision) > 0 && read
    ? { state: 'published', booths: read }
    : { state: 'failed' };
}

/** The decoder says so when the bytes aren't a text. */
const isCoding = (error: unknown): boolean =>
  (error as { code?: unknown } | null)?.code ===
  'ERR_ENCODING_INVALID_ENCODED_DATA';

const NOTHING: Promise<BoothsAnswer> = Promise.resolve({ state: 'none' });

/**
 * The published booths, for the page of Worlds. The page gives no address and
 * no other value along, so it can send nothing out with the question.
 */
export function boothsTable(fetch: Fetch, clock = Date.now): OwnTable {
  /** `at` is when the answer came. Until then every question gets the same one. */
  let last = { at: Number.NEGATIVE_INFINITY, answer: NOTHING };
  return {
    names: ['worlds.booths'],
    async run() {
      if (clock() - last.at >= REST) {
        const next = {
          at: Number.POSITIVE_INFINITY,
          answer: fetchBooths(fetch),
        };
        last = next;
        void next.answer.then(() => {
          next.at = clock();
        });
      }
      return { ok: true, value: await last.answer };
    },
  };
}
