import { type QueryClient, queryOptions } from '@tanstack/react-query';
import { ApiError } from '../../api';
import { change } from '../../lib/change';
import { call as callMac } from '../../this-mac';

/** Reads. The names are fixed in the main process. */
async function call<Value>(name: string, values?: object): Promise<Value> {
  const answer = await callMac(`remembered.${name}`, values);
  if (!answer.ok) throw new ApiError('not_done');
  const { value, code } = answer.value as { value: Value; code?: string };
  if (code !== undefined) throw new ApiError(code);
  return value;
}

export interface SavedNote {
  id: string;
  title: string;
  body: string;
  origin: 'user' | 'mcp' | 'unknown';
  editedBy: 'user' | 'mcp' | null;
  createdAt: number;
  updatedAt: number;
}

/** Hears what became of one change, also when its form is gone by then. */
export type Tell = {
  done: (word: 'added' | 'saved') => void;
  failed: (code: string) => void;
};

type Text = Pick<SavedNote, 'title' | 'body'>;
export const addMemory = async (text: Text) =>
  (await change('remembered.add', text)).code;
/** Refused when the memory was changed since this page read it. */
export const saveMemory = async (
  { id, updatedAt }: Pick<SavedNote, 'id' | 'updatedAt'>,
  text: Text
) => (await change('remembered.save', { id, seen: updatedAt, ...text })).code;
/**
 * The app asks over the window before it deletes. Refused when the memory was
 * changed since this page read it. The answer says how long Undo can work.
 */
export const removeMemory = ({
  id,
  updatedAt,
}: Pick<SavedNote, 'id' | 'updatedAt'>) =>
  change<{ undoMs: number }>('remembered.remove', { id, seen: updatedAt });
export const bringBack = async (id: string) =>
  (await change('remembered.bringBack', { id })).code;

/** Something that a message offered to remember. */
export type Learned = {
  id: string;
  /** The message it came from. */
  turn: string;
  status: 'proposed' | 'accepted' | 'auto' | 'skipped' | 'undone';
  /** A record it needs is gone, or outside its chat. */
  stale: boolean;
  /** Links that were there already, so nothing was made. */
  existing?: true;
  /** Changed since, so an undo left them. */
  kept?: number;
  /** The record that was meant. */
  choice?: string | null;
  /** The record that was made, as it is called now. Null once it is gone. */
  made?: string | null;
} & (
  | { kind: 'fact' | 'concept'; text: string }
  | {
      kind: 'clarify';
      text: string;
      options: { id: string; title: string | null }[];
    }
  | { kind: 'link'; from: string | null; to: string | null; label: string }
);
/** Nobody has answered it yet. `chat` is the name of its chat, or the question while it has none. */
export type Waiting = Learned & { chat: string };
/** `again` offers it once more. */
export type Verb = 'accept' | 'skip' | 'undo' | 'again';
export type Said = { label?: string; text?: string; choice?: string };
export const answerLearned = (
  { id, turn }: Pick<Learned, 'id' | 'turn'>,
  verb: Verb,
  said: Said = {}
) => change<Learned>('remembered.answer', { id, turn, verb, ...said });

export type LearningMode = 'off' | 'review' | 'auto';

const KEY = 'remembered-page';
export const rememberedKeys = { all: [KEY] as const };
const query = <Value>(name: string) =>
  queryOptions({
    queryKey: [KEY, name],
    queryFn: () => call<Value>(name),
    refetchOnMount: 'always',
    refetchOnWindowFocus: true,
  });

export const savedQuery = query<SavedNote[]>('saved');
export const waitingQuery = query<Waiting[]>('waiting');
export const learningQuery = query<{ mode: LearningMode }>('learning');
export const inChatsQuery = query<{ recall: boolean }>('use');
export const setMode = async (mode: LearningMode) =>
  (await change('remembered.setMode', { mode })).code;

/** The app takes 16 reads at once and refuses more. A long chat has more answers than that. */
const AT_ONCE = 4;
let reading = 0;
const queued: (() => void)[] = [];
/** Waits for its place. One that nobody needs any more takes none. */
async function inTurn<Value>(signal: AbortSignal, run: () => Promise<Value>) {
  if (reading >= AT_ONCE)
    await new Promise<void>((resolve) => queued.push(resolve));
  else reading += 1;
  // From here on it has a place, and hands it on when it ends.
  try {
    signal.throwIfAborted();
    return await run();
  } finally {
    const next = queued.shift();
    if (next) next();
    else reading -= 1;
  }
}

type OfTurn = { mode: LearningMode; items: Learned[] };
/** What one message offered. Nothing new is looked for. */
export const learnedQuery = (turn: string) =>
  queryOptions({
    queryKey: [KEY, 'learned', turn],
    queryFn: ({ signal }) =>
      inTurn(signal, () => call<OfTurn>('learned', { turn })),
    retry: false,
  });
/** After an answer: Lumen looks at the question once, if it may learn. No model is asked. */
export async function look(client: QueryClient, chat: string, turn: string) {
  const found = await change<OfTurn | null>('remembered.look', { chat, turn });
  if (found.code !== null) return;
  const { queryKey } = learnedQuery(turn);
  // Learning is off, so nothing was looked at. What was kept before is only read again.
  if (!found.value) return client.invalidateQueries({ queryKey });
  // A read that began before must not take its place.
  await client.cancelQueries({ queryKey });
  client.setQueryData(queryKey, found.value);
}
