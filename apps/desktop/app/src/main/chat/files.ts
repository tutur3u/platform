import {
  FILE_BYTES,
  type FilesGo,
  MOST_FILES,
  type Reads,
  readsOf,
  receiversOf,
} from '../../shared/chat-files.ts';
import {
  type Check,
  exactly,
  list,
  maybe,
  named,
  oneOf,
  only,
  Refused,
  words,
  yesNo,
} from '../pages/check.ts';
import { Failed } from './engine.ts';

/** The files of one question: what a page may send, and what the engine says of them. */

/** The engine reads a file and may write down speech before it answers. */
export const SAVE_MS = 120_000;
/** A file as text in a request, with room for its name. */
export const SAVE_BYTES = Math.ceil((FILE_BYTES * 4) / 3) + 8_192;

const provider = words(40, /^[a-z0-9-]+$/);
const model = words(200, /^\P{Cc}+$/u);
const place = oneOf('device', 'network', 'cloud');
const reads = oneOf('whole', 'words', 'not');

/** How the engine calls a file that is not in Records yet. None of it is a name or a text of the person. */
const waiting = words(
  90,
  /^(?:document|picture:[0-9a-f]{64}|pdf:\d{1,9}|(?:audio|video):\d{1,9}:\d{1,9})$/
);

const bytes: Check<Uint8Array> = (value) => {
  if (!(value instanceof Uint8Array)) throw new Refused();
  if (!value.byteLength || value.byteLength > FILE_BYTES) throw new Refused();
  return value;
};
const fileName: Check<string> = (value) => {
  const name = words(1_000)(value);
  if (!name.trim()) throw new Refused();
  return name;
};

export type SentFile = { name: string; as: string; bytes: Uint8Array };
/** `who` and `reads` are what the person read above the text. Anything else now is not sent. */
export type SentFiles = { list: SentFile[]; who: string[]; reads: Reads[] };

export const sentFiles: Check<SentFiles> = (value) => {
  const given = exactly({
    list: list(exactly({ name: fileName, as: waiting, bytes }), MOST_FILES, 1),
    who: list(words(200), 20),
    reads: list(reads, MOST_FILES, 1),
  })(value) as SentFiles;
  if (given.reads.length !== given.list.length) throw new Refused();
  return given;
};

export const filesGoFrom = exactly({
  files: list(waiting, MOST_FILES, 1),
  provider: maybe(provider),
  model: maybe(model),
}) as Check<{ files: string[]; provider?: string; model?: string }>;

export type Takes = ('picture' | 'pdf' | 'audio' | 'video')[];
/** Which models a menu wants to know this of. */
export const takesFrom = exactly({
  models: list(exactly({ provider, model }), 60),
}) as Check<{ models: { provider: string; model: string }[] }>;
/** One small made-up file of each kind. None of them exists, and only what a model would do with it is asked. */
const SAMPLES = [
  `picture:${'0'.repeat(64)}`,
  'pdf:1',
  'audio:1:1',
  'video:1:1',
];
export const samplesPath = (answer: { provider: string; model: string }) =>
  goesPath(SAMPLES, answer);
export function takesOf(answer: unknown): Takes {
  const now = filesGo(answer, SAMPLES.length);
  return [
    ...(now.pictures ? (['picture'] as const) : []),
    ...now.files.flatMap(({ native }) => (native?.goes ? [native.kind] : [])),
  ];
}

export const goesPath = (
  files: readonly string[],
  answer?: { provider?: string; model?: string },
  asked?: number
) => {
  const query = new URLSearchParams();
  if (answer?.provider && answer.model) {
    query.set('provider', answer.provider);
    query.set('model', answer.model);
  }
  for (const file of files) {
    query.append('file', file);
    if (asked !== undefined) query.append('asked', String(asked));
  }
  return `/api/chat-files/goes?${query}`;
};

const id = words(100, /^[^\p{Cc}]+$/u);
const native = only({ kind: oneOf('pdf', 'audio', 'video'), goes: yesNo });
const goes = only({
  receivers: list(
    only({
      label: words(120),
      place: oneOf('linked', 'network', 'cloud'),
    }),
    50
  ),
  files: list(
    only({
      picture: yesNo,
      part: oneOf('text', 'saved', 'name'),
      native: maybe(native),
      changed: maybe(yesNo),
    }),
    MOST_FILES
  ),
  pictures: maybe(only({ provider: words(120), model: words(200), place })),
  other: maybe(words(200)),
  originals: maybe(named(/^[^\p{Cc}]{1,100}$/u, id, MOST_FILES)),
}) as Check<Goes>;
export type Goes = Omit<FilesGo, 'files'> & {
  /** `changed`: it was replaced since the time that was asked for. */
  files: (FilesGo['files'][number] & { changed?: boolean })[];
  /** By record, the very file that this was said about. */
  originals?: Record<string, string>;
};
export const filesGo = (answer: unknown, count: number): Goes => {
  const found = goes(answer);
  if (found.files.length !== count) throw new Refused();
  return found;
};

export const savedFile = only({
  original: only({ id, record: id }),
}) as Check<{ original: { id: string; record: string } }>;

const same = (one: readonly string[], other: readonly string[]) =>
  one.length === other.length && one.every((item, at) => item === other[at]);

/** Nothing goes that the person read otherwise, and no file that the model gets nothing of. */
export function checkTold(now: FilesGo, told: SentFiles) {
  const isSame =
    same(receiversOf(now), [...told.who].sort()) &&
    told.reads.every((one, at) => one === readsOf(now, at));
  if (!isSame || told.reads.includes('not')) throw new Failed('files_changed');
}

/** What a question says about its files. Only records are named, and each with the very file that was attached. */
export type AskedFiles = {
  page: { kind: 'files'; ids: string[] };
  pictures: {
    provider?: string;
    model?: string;
    place?: string;
    whole?: string[];
    originals: Record<string, string>;
  };
};
export function askedFiles(
  saved: readonly { id: string; record: string }[],
  now: FilesGo
): AskedFiles {
  const whole = saved.flatMap(({ record }, at) =>
    now.files[at]?.native?.goes ? [record] : []
  );
  return {
    page: { kind: 'files', ids: [...new Set(saved.map((one) => one.record))] },
    pictures: {
      ...(now.pictures && { ...now.pictures, whole: [...new Set(whole)] }),
      originals: Object.fromEntries(
        saved.map(({ record, id: original }) => [record, original])
      ),
    },
  };
}

/** The same for a question that is asked again. Without the file behind each record only words go. */
export function againFiles(ids: readonly string[], now: Goes): AskedFiles {
  const originals = now.originals ?? {};
  const isKnown = ids.every((record) => Object.hasOwn(originals, record));
  const { page, pictures } = askedFiles(
    ids
      .filter((record) => Object.hasOwn(originals, record))
      .map((record) => ({ record, id: originals[record] ?? '' })),
    now
  );
  return {
    page: { ...page, ids: [...ids] },
    pictures: isKnown ? pictures : { originals: pictures.originals },
  };
}

const sentAlong = only({
  kind: words(40),
  records: list(only({ id: words(200), title: words(1_000) }), 100),
}) as Check<{
  kind: string;
  records: { id: string; title: string }[];
}>;
/** The files that went with a question, by the names they have now. */
export function filesOf(page: unknown): { id: string; title: string }[] {
  if (page === undefined || page === null) return [];
  try {
    const { kind, records } = sentAlong(page);
    return kind === 'files' ? records.slice(0, MOST_FILES) : [];
  } catch {
    return [];
  }
}
