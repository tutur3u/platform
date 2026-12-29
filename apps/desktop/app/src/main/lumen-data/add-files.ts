import { Declined, Failed, shaped } from '../engine/calls.ts';
import { list, oneOf, only, words, yesNo } from '../pages/check.ts';
import {
  mayAddFiles,
  type Outcome,
  outcomeWords,
  type Receiver,
  type Why,
} from './file-words.ts';
import { FILE_BYTES, KINDS, plainName, readChosenFile } from './read-file.ts';
import type { DataHost, Work } from './work.ts';

const KB = 1_024;
/** Each is read whole, one after the other. */
const MOST_FILES = 50;
/** Reading the words in a picture may take the engine half a minute. */
const FILE_MS = 3 * 60_000;
/** In base64, with its name beside it. */
const SENDS = Math.ceil((FILE_BYTES * 4) / 3) + 8 * KB;

/** A box has said what became of each file, so the page has nothing to add. */
export const TOLD = 'told';

const goes = only({
  receivers: list(
    only({
      label: words(200),
      place: oneOf('linked', 'network', 'cloud'),
    }),
    50
  ),
});
const kept = only({
  original: only({ text: yesNo }),
  cut: yesNo,
  existed: yesNo,
});

const WHY: Readonly<Record<string, Why>> = {
  data_size: 'too_large',
  request_too_large: 'too_large',
  data_file_format: 'kind',
  data_file_old: 'old',
  data_file_locked: 'locked',
  data_file_heavy: 'heavy',
};
const MOVED = 'receivers_changed';

/** Who outside of this computer gets text of files that are added now. */
async function receiversOf(now: Work): Promise<Receiver[]> {
  const answer = await now.get('/api/chat-files/goes', { takes: 64 * KB });
  return shaped(() => goes(answer).receivers as Receiver[]);
}
const oneText = (receivers: Receiver[]) =>
  JSON.stringify(receivers.map(({ label, place }) => [place, label]).sort());

/**
 * Puts files that the person chose into the project that is open. The engine
 * keeps each with its original. The page learns no name and no path.
 */
export async function addFiles(
  host: DataHost,
  now: Work
): Promise<null | typeof TOLD> {
  const { project, still } = now;
  const paths = await host.open([...KINDS]);
  still();
  if (!paths || paths.length === 0) throw new Failed('cancelled');
  if (paths.length > MOST_FILES) throw new Failed('too_many');
  const receivers = await receiversOf(now);
  const question = mayAddFiles(
    host.language,
    project.name,
    paths.length,
    receivers
  );
  if (!(await host.ask(question))) throw new Failed('cancelled');
  /** What the person agreed to has to hold for each file, not only the first. */
  const asAgreed = async () => {
    if (oneText(await receiversOf(now)) !== oneText(receivers))
      throw new Failed(MOVED);
  };
  const outcome: Outcome = {
    ...{ added: 0, already: 0 },
    ...{ cut: [], noText: [], refused: [] },
  };
  for (const [at, path] of paths.entries()) {
    still();
    if (await addOne(host, now, path, outcome, asAgreed)) continue;
    const rest = paths.slice(at).map(plainName);
    outcome.refused.push(...rest.map((name) => ({ name, why: 'goes' as Why })));
    break;
  }
  const said = outcomeWords(host.language, outcome);
  if (!said) return null;
  still();
  await host.tell(said);
  return TOLD;
}

/** False: somebody else would get the text by now, so nothing more is sent. */
async function addOne(
  host: DataHost,
  now: Work,
  path: string,
  outcome: Outcome,
  asAgreed: () => Promise<void>
): Promise<boolean> {
  const name = plainName(path);
  const bytes = await readChosenFile(path, host.folder);
  now.still();
  if (typeof bytes === 'string') {
    outcome.refused.push({ name, why: bytes });
    return true;
  }
  const data = Buffer.from(bytes).toString('base64');
  try {
    const answer = await now.change(
      {
        method: 'POST',
        path: '/api/chat-files',
        body: { name, data, locale: host.language },
      },
      { sends: SENDS, takes: 64 * KB, within: FILE_MS },
      asAgreed
    );
    const { original, cut, existed } = shaped(() => kept(answer));
    if (existed) outcome.already++;
    else outcome.added++;
    if (!(original as { text: boolean }).text) outcome.noText.push(name);
    else if (cut) outcome.cut.push(name);
  } catch (error) {
    if (error instanceof Failed && error.message === MOVED) return false;
    // Only the engine's own no to this one file, which it then didn't keep.
    // After an error of its own nobody knows, so that ends the whole.
    const isAboutFile =
      error instanceof Declined && /^(?:data|request)_/.test(error.message);
    if (!isAboutFile) throw error;
    outcome.refused.push({ name, why: WHY[error.message] ?? 'failed' });
  }
  return true;
}
