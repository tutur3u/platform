import { queryOptions } from '@tanstack/react-query';
import { ApiError } from '../../api';
import { change } from '../../lib/change';
import { call as callMac } from '../../this-mac';

/** Reads. The names are fixed in the main process. */
async function call<Value>(name: string): Promise<Value> {
  const answer = await callMac(`remembered.${name}`);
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

/** Something a chat offered to remember. Nobody has answered it yet. */
export type Waiting = {
  id: string;
  /** A record it needs is gone, or outside its chat. */
  stale: boolean;
  /** The name of the chat, or the question while it has none. */
  chat: string;
} & (
  | { kind: 'fact' | 'concept' | 'clarify'; text: string }
  | { kind: 'link'; from: string | null; to: string | null }
);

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
