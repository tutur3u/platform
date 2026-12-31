import type { Call, Change, Get } from './call.ts';
import { Failed, shaped } from './engine.ts';
import {
  checkTold,
  filesGo,
  type Goes,
  goesPath,
  SAVE_BYTES,
  SAVE_MS,
  samplesPath,
  savedFile,
  type Takes,
  takesOf,
  type SentFiles,
} from './files.ts';
import type { Model } from './values.ts';
import type { FilesGo } from '../../shared/chat-files.ts';
import { addressOf } from './search-place.ts';
import type { Searched } from './words.ts';

const ANSWER = 64 * 1_024;
const LINKED = { label: 'LM Studio', place: 'linked' } as const;

const withLinked = (goes: Goes): Goes =>
  goes.receivers.some(
    ({ label, place }) => label === LINKED.label && place !== 'cloud'
  )
    ? goes
    : { ...goes, receivers: [...goes.receivers, LINKED] };

/** What Chat asks the engine about the files of a question. */
export function createFileCalls(
  get: Get,
  change: Change,
  worksAlone: (call: Call) => Promise<boolean>,
  readSearch: (call: Call) => Promise<Searched>
) {
  /**
   * The engine names LM Studio only while it knows that another computer is
   * linked with it. While nobody can tell, it counts as linked here too.
   */
  const mayLeave = async (call: Call, provider?: string) =>
    (provider === 'lmstudio' && !(await worksAlone(call))) ||
    (await readSearch(call)).place === 'unsure';
  /** What a model would get of these files, and who else. Nothing of them is sent for this. */
  const readGoes = async (
    call: Call,
    files: readonly string[],
    answer?: { provider?: string; model?: string },
    asked?: number
  ): Promise<Goes> => {
    const [found, mayGo] = await Promise.all([
      get(call, goesPath(files, answer, asked), ANSWER),
      mayLeave(call, answer?.provider),
    ]);
    const goes = shaped(() => filesGo(found, files.length));
    return mayGo ? withLinked(goes) : goes;
  };
  /**
   * Keeps the files in Records, as a question can only name records. Whoever
   * reads Records in the background gets them from here on, so the person has
   * agreed before. A file that is there already is not kept twice.
   */
  const saveFiles = async (
    call: Call,
    told: SentFiles,
    model: Model,
    locale: string
  ) => {
    const saved: { id: string; record: string }[] = [];
    try {
      for (const [at, { name, bytes }] of told.list.entries()) {
        // Keeping one can take a while, and who reads Records may have changed since.
        if (at) {
          const names = told.list.map(({ as }) => as);
          checkTold(await readGoes(call, names, model), told);
          call.still();
        }
        const data = Buffer.from(
          bytes.buffer,
          bytes.byteOffset,
          bytes.byteLength
        ).toString('base64');
        const answer = await change(
          call,
          {
            method: 'POST',
            path: '/api/chat-files',
            body: { name, data, locale },
          },
          SAVE_BYTES,
          AbortSignal.timeout(SAVE_MS)
        );
        call.still();
        saved.push(shaped(() => savedFile(answer)).original);
      }
    } finally {
      // A copy in Records is no question that was sent.
      call.sent = false;
    }
    const names = saved.map(({ record }) => `record:${record}`);
    return { saved, goes: await readGoes(call, names, model) };
  };

  /** Files of a question that is asked again go to whoever answers now, but only the ones it was asked with. */
  const readAgain = async (
    call: Call,
    turn: { createdAt: number; files?: { id: string }[] } | undefined,
    model: Model
  ) => {
    if (!turn?.files) return undefined;
    const ids = turn.files.map(({ id }) => id);
    const names = ids.map((id) => `record:${id}`);
    const goes = await readGoes(call, names, model, turn.createdAt);
    if (goes.files.some(({ changed }) => changed))
      throw new Failed('file_replaced');
    return { ids, goes };
  };

  /** What each model takes as it is. Null where nobody knows. */
  const readTakes = async (
    call: Call,
    models: readonly { provider: string; model: string }[]
  ): Promise<(Takes | null)[]> => {
    const found: (Takes | null)[] = models.map(() => null);
    let next = 0;
    const work = async () => {
      while (next < models.length) {
        const at = next;
        next += 1;
        const model = models[at];
        if (!model) return;
        try {
          const answer = await get(call, samplesPath(model), ANSWER);
          found[at] = shaped(() => takesOf(answer));
        } catch {
          call.still();
        }
      }
    };
    await Promise.all(Array.from({ length: 6 }, work));
    return found;
  };

  /** Where the programs answer that run on another computer, as a yes is only for that one. */
  const readNear = async (call: Call, goes: FilesGo | undefined) => {
    if (!goes?.receivers.some(({ place }) => place === 'network')) return null;
    const servers = ['ollama', 'lmstudio'];
    return JSON.stringify(
      await Promise.all(servers.map((server) => addressOf(call, get, server)))
    );
  };

  return { readAgain, readNear, readGoes, readTakes, saveFiles };
}
