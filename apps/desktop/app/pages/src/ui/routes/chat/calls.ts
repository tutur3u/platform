import { type QueryClient, queryOptions } from '@tanstack/react-query';
import type { FilesGo, Reads } from '../../../../../src/shared/chat-files';
import { ApiError } from '../../api';
import { call as callMac } from '../../this-mac';
import type {
  Chat,
  Chosen,
  Model,
  Models,
  OpenChat,
  Running,
  SoFar,
} from './types';

/** Asks the main process. Its own no comes as a short code. Without one nothing was done, unless the app was locked before the answer came. */
async function call<Value>(name: string, values: object = {}): Promise<Value> {
  const answer = await callMac(`chat.${name}`, values);
  if (!answer.ok) {
    const why: string = answer.why;
    throw new ApiError(why === 'unknown' ? why : 'not_done');
  }
  const { value, code } = answer.value as { value: Value; code?: string };
  if (code !== undefined) throw new ApiError(code);
  return value;
}

/** Everything Chat asks of the main process. The names and their values are fixed there. */
const KEY = 'chat-page';
export const chatKeys = {
  all: [KEY] as const,
  lists: [KEY, 'list'] as const,
  chat: (chat: string) => [KEY, 'chat', chat] as const,
  running: [KEY, 'running'] as const,
};

export const chatsQuery = (q: string) =>
  queryOptions({
    queryKey: [...chatKeys.lists, q],
    queryFn: () => call<Chat[]>('chats', q ? { q } : {}),
  });
export const chatQuery = (chat: string) =>
  queryOptions({
    queryKey: chatKeys.chat(chat),
    queryFn: () => call<OpenChat>('chat', { chat }),
    retry: false,
  });
export const preferredQuery = queryOptions({
  queryKey: [KEY, 'preferred'],
  queryFn: () => call<Pick<Chosen, 'provider' | 'model'> | null>('preferred'),
  retry: false,
});

export const modelsQuery = queryOptions({
  queryKey: [KEY, 'models'],
  queryFn: () => call<Models>('models'),
  // Only the menu's own gesture may contact model providers.
  enabled: false,
  retry: false,
  staleTime: Number.POSITIVE_INFINITY,
  refetchOnWindowFocus: false,
  refetchOnReconnect: false,
});
/** The models of this Mac. They are read as Chat opens, and no service on the internet hears of it. */
export const modelsHereQuery = queryOptions({
  queryKey: [KEY, 'models-here'],
  queryFn: () => call<Model[]>('modelsHere'),
  retry: false,
  staleTime: 30_000,
});
/** Brings a model of this Mac into memory for the chat that is open. Nothing waits for it, and nothing of the chat goes along. */
export const warm = ({ provider, model }: Pick<Chosen, 'provider' | 'model'>) =>
  call<unknown>('warm', { provider, model }).catch(() => {});
/** What is being written, also in chats that are not open. Asked often only while there is something. */
export const runningQuery = queryOptions({
  queryKey: chatKeys.running,
  queryFn: () => call<Running[]>('running'),
  refetchInterval: ({ state }) =>
    state.data?.some(
      (run) => run.state === 'waiting' || run.state === 'writing'
    )
      ? 2_000
      : 30_000,
});

export interface Question {
  resolve: true;
  picked: Chosen | null;
  chat: string;
  question: string;
  locale: 'en' | 'vi';
  seen: string;
  replace?: string;
  files?: SentFiles;
}
/** Files that go with a question, and what the page said about them: who gets them, and what the model reads of each. */
export interface SentFiles {
  list: { name: string; as: string; bytes: Uint8Array }[];
  who: string[];
  reads: Reads[];
}
/** What of these files a model would get, and who else. Nothing of them is sent for this. */
export const filesGoQuery = (files: string[], model: Pick<Chosen, 'provider' | 'model'> | undefined) => {
  const values = {
    files,
    ...(model && { provider: model.provider, model: model.model }),
  };
  return queryOptions({
    queryKey: [KEY, 'files-go', values],
    queryFn: () => call<FilesGo>('filesGo', values),
    retry: false,
    gcTime: 0,
  });
};
export type Takes = ('picture' | 'pdf' | 'audio' | 'video')[];
/** What each of these models takes as it is, in their order. Null where nobody knows. */
export const takesQuery = (models: readonly Pick<Chosen, 'provider' | 'model'>[]) =>
  queryOptions({
    queryKey: [KEY, 'takes', models],
    queryFn: () => call<(Takes | null)[]>('takes', { models }),
    retry: false,
    staleTime: 60_000,
  });
export const beginChat = (
  input: Pick<Question, 'question' | 'locale' | 'picked' | 'files'>
) =>
  call<{ chat: string; seen: string; code?: string; run?: string }>(
    'ask', { ...input, first: true }
  );
export const ask = (question: Question) =>
  call<{ run: string }>('ask', { ...question });
export const next = (run: string, after: number) =>
  call<SoFar>('next', { run, after });
export const join = (chat: string, run: string) =>
  call<{ run: string }>('join', { chat, run });
export const stop = (chat: string, run: string) =>
  call<unknown>('stop', { chat, run });
export const seenAnswer = (chat: string) =>
  call<unknown>('seenAnswer', { chat });
/** When it isn't clear whether there is a new chat now, the list is read again. Nothing is tried twice. */
export async function newChat(client: QueryClient) {
  try {
    return await call<Chat>('newChat');
  } catch (error) {
    if (error instanceof ApiError && error.code === 'unknown')
      void client.invalidateQueries({ queryKey: chatKeys.lists });
    throw error;
  }
}
export const label = (
  chat: string,
  change: { title: string } | { pinned: boolean } | { archived: boolean }
) => call<Chat>('label', { chat, ...change });
export const deleteChat = (chat: string) =>
  call<unknown>('deleteChat', { chat });
/** Text that wasn't sent, of one chat. The app keeps it on this Mac. Null is the new chat, and an empty text takes it away. */
export interface Unsent {
  text: string;
  whose: string;
  aside: boolean;
  isSaved: boolean;
  /** How often the account has changed until now, and until this page first asked. */
  accounts: number;
  since: number;
}
export const readUnsent = (chat: string | null) =>
  call<Unsent>('unsent', { chat });
/** False if the app has the text but can't save it. */
export const keepUnsent = (chat: string | null, text: string, whose: string) =>
  call<boolean>('keepUnsent', { chat, text, whose });
export const skillsOff = () => call<unknown>('skills');
