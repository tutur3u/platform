import {
  DICTATION_CODES,
  type DictationState,
  PIECE_BYTES,
  type SpeechDownload,
  WAV_HEAD,
} from '../../shared/dictation.ts';
import {
  type Check,
  exactly,
  list,
  maybe,
  oneOf,
  only,
  Refused,
  whole,
  words,
  yesNo,
} from '../pages/check.ts';

/** What this part takes from a page and from the engine, and nothing else. */

const id = words(100, /^[a-z0-9]+(?:-[a-z0-9]+)*$/);
/** The engine reads the head of the file once more. */
const piece: Check<Uint8Array> = (value) => {
  if (!(value instanceof Uint8Array)) throw new Refused();
  const size = value.byteLength;
  if (size <= WAV_HEAD || size > PIECE_BYTES || size % 2) throw new Refused();
  return new Uint8Array(value);
};

export const FROM_PAGE = {
  'dictation.state': exactly({}),
  'dictation.download': exactly({ model: id }),
  'dictation.cancel': exactly({}),
  'dictation.remove': exactly({ model: id }),
  'dictation.open': exactly({}),
  'dictation.write': exactly({ sound: piece }),
} satisfies Record<string, Check>;
export type Name = keyof typeof FROM_PAGE;
export type Given = { model: string; sound: Uint8Array };

const CODES: ReadonlySet<string> = new Set(DICTATION_CODES);
export const known = (code: string) => (CODES.has(code) ? code : 'failed');

type Told = {
  supported: boolean;
  models: { id: string; name: string; bytes: number; downloaded: boolean }[];
  job: {
    state: SpeechDownload['state'];
    progress?: { completed: number; total?: number };
    error?: string;
  };
  jobModel?: string;
};
const told = only({
  supported: yesNo,
  models: list(
    only({ id, name: words(120), bytes: whole(1), downloaded: yesNo }),
    20
  ),
  job: only({
    state: oneOf('idle', 'working', 'done', 'cancelled', 'failed'),
    progress: maybe(only({ completed: whole(), total: maybe(whole()) })),
    error: maybe(words(64)),
  }),
  jobModel: maybe(id),
}) as Check<Told>;

export function stateOf(answer: unknown): DictationState {
  const { supported, models, job, jobModel } = told(answer);
  const here = models.filter((one) => one.downloaded);
  // A larger one of the same kind makes fewer mistakes.
  const [best] = here.sort((one, two) => two.bytes - one.bytes);
  return {
    isSupported: supported,
    models: models.map(({ id, name, bytes, downloaded }) => ({
      ...{ id, name, sizeBytes: bytes, isHere: downloaded },
    })),
    download: {
      state: job.state,
      ...(jobModel !== undefined && { model: jobModel }),
      ...job.progress,
      ...(job.error !== undefined && { code: known(job.error) }),
    },
    model: supported ? (best?.id ?? null) : null,
  };
}

/** No more than somebody says in half a minute, however fast. */
export const written = only({ text: words(10_000) }) as Check<{ text: string }>;
