import { useSyncExternalStore } from 'react';
import { type QueryClient, queryOptions } from '@tanstack/react-query';
import { type AddedOriginal, cleanName, FILE_LIMITS, type FileKind, type FileProblem, type Original, pictureMime, pictureProblem, typeOfFile } from '../chat-files/types';
import type { PageRef } from '../chat-page/types';
import type { ChatScope, ChatTurn } from '../chat/types';
import { LIBRARY } from '../mind/types';
import { api, apiBlob, ApiError } from './api';
import { fileBase64 } from './lib/import-files';

/**
 * A file with a question. Until the question is sent it is only in this page: removing it leaves nothing behind. Sending
 * saves it, and then `record` takes the place of `file`, so trying again never sends it twice.
 */
export interface ChatFile {
  id: string;
  name: string;
  kind?: FileKind;
  bytes?: number;
  file?: File;
  /** A small copy of a picture, as data. */
  thumb?: string;
  /** Of the bytes of a picture that waits. */
  hash?: string;
  /** It was a text for the box, so it can go back there. */
  pasted?: boolean;
  /** Letters in a text that waits. Of other files nobody knows before they are read. */
  chars?: number;
  record?: string;
}
export type AddProblem = { key: FileProblem | 'files.most'; name: string };

/** As large as a small copy is shown on a sharp screen. */
const THUMB = 320;

const dataUrl = (bytes: Uint8Array, mime: string) => `data:${mime};base64,${bytes.toBase64()}`;

/** Draws a small copy. Its size was checked before, so nothing huge is ever unpacked. Rejects for a picture that cannot be drawn. */
async function smallCopy(bytes: Uint8Array) {
  const image = new Image();
  image.src = pictureUrl(bytes);
  await image.decode();
  const scale = Math.min(1, THUMB / Math.max(image.naturalWidth, image.naturalHeight));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
  canvas.getContext('2d')!.drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/png');
}
/** The picture itself, for an image element. Only what its first bytes say it is, and only within the limits. */
export function pictureUrl(bytes: Uint8Array) {
  const mime = pictureMime(bytes);
  const problem = mime ? pictureProblem(bytes) : 'files.damaged';
  if (problem) throw new Error(problem);
  return dataUrl(bytes, mime!);
}

/** Counted as the server counts them. */
const lettersIn = (bytes: Uint8Array) => new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes).trim().length;

/** By this Lumen knows a picture that is in Library already. */
const hashOf = async (bytes: Uint8Array<ArrayBuffer>) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map((byte) => byte.toString(16).padStart(2, '0')).join('');

/** Chats with files that are still being read. A question must not leave without them, so it waits. */
const reading = new Map<string, number>();
const listeners = new Set<() => void>();
export async function whileReading<T>(chat: string, work: () => Promise<T>) {
  const count = (by: number) => {
    const left = (reading.get(chat) ?? 0) + by;
    if (left) reading.set(chat, left);
    else reading.delete(chat);
    for (const listener of [...listeners]) listener();
  };
  count(1);
  try { return await work(); } finally { count(-1); }
}
export const isReading = (chat: string) => reading.has(chat);
export const useReading = (chat: string) => useSyncExternalStore((notify) => { listeners.add(notify); return () => { listeners.delete(notify); }; }, () => isReading(chat), () => false);

/** Looks at files somebody added. `have` is how many are there already. */
export async function readFiles(files: readonly File[], have: number): Promise<{ files: ChatFile[]; problems: AddProblem[] }> {
  const found: ChatFile[] = [];
  const problems: AddProblem[] = [];
  for (const file of files) {
    const name = cleanName(file.name);
    if (have + found.length >= FILE_LIMITS.files) { problems.push({ key: 'files.most', name }); break; }
    if (file.size > FILE_LIMITS.bytes) { problems.push({ key: 'files.tooBig', name }); continue; }
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const type = typeOfFile(name, bytes);
      if (typeof type === 'string') { problems.push({ key: type, name }); continue; }
      found.push({ id: crypto.randomUUID(), name, kind: type.kind, bytes: file.size, file, ...(type.kind === 'text' && type.mime !== 'text/html' ? { chars: lettersIn(bytes) } : {}), ...(type.kind === 'picture' ? { thumb: await smallCopy(bytes), hash: await hashOf(bytes) } : {}) });
    } catch {
      // It went away, may not be read, or cannot be drawn.
      problems.push({ key: 'files.damaged', name });
    }
  }
  return { files: found, problems };
}

/**
 * The files in the clipboard, or none when its text is meant. Word, Excel and browsers put a picture of the text beside the
 * text itself. A file copied in Finder comes with its name as text, and that is no text to paste.
 */
export function pastedFiles(clipboard: Pick<DataTransfer, 'files' | 'getData'>, now = new Date()): File[] {
  const files = [...clipboard.files];
  if (!files.length || (clipboard.getData('text/plain').trim() && clipboard.getData('text/html'))) return [];
  const two = (n: number) => String(n).padStart(2, '0');
  const time = `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())} ${two(now.getHours())}.${two(now.getMinutes())}.${two(now.getSeconds())}`;
  // A screenshot has no name of its own: every browser calls it "image".
  return files.map((file, index) => /^image\.\w+$/.test(file.name)
    ? new File([file], `Screenshot ${time}${index ? ` ${index + 1}` : ''}${/\.\w+$/.exec(file.name)![0]}`, { type: file.type }) : file);
}

/** A chat about chosen records cannot read a new file, and neither can one about datasets without Library. */
export const takesFiles = (scope: ChatScope | undefined) => !scope || scope.kind === 'all' || (scope.kind === 'collections' && scope.ids.includes(LIBRARY));

/** What the question is asked with once every file is saved. */
export const filesPage = (files: readonly ChatFile[]): PageRef | undefined => files.length ? { kind: 'files', ids: files.map(({ record }) => record!) } : undefined;

/** Saves the files that are not in Library yet, one after another. What was saved before a failure is not sent again. */
export async function saveFiles(client: QueryClient, files: readonly ChatFile[], locale: string, signal?: AbortSignal): Promise<AddedOriginal[]> {
  const added: AddedOriginal[] = [];
  try {
    for (const item of files) {
      if (item.record || !item.file) continue;
      const result = await api<AddedOriginal>('/api/chat-files', { method: 'POST', signal, body: { name: item.name, data: await fileBase64(item.file), locale } });
      added.push(result);
      client.setQueryData(originalQuery(result.original.record).queryKey, result.original);
      Object.assign(item, { record: result.original.record, file: undefined });
    }
  } finally {
    if (added.length) for (const key of ['records', 'collections', 'titles', 'graph', 'mind', 'raw-list']) void client.invalidateQueries({ queryKey: [key] });
  }
  return added;
}

export const originalQuery = (record: string) => queryOptions({
  queryKey: ['chat-file', record], staleTime: 60_000, retry: false,
  queryFn: async () => (await api<{ original: Original | null }>(`/api/chat-files/record/${encodeURIComponent(record)}`)).original,
});
/** The original of a file, new on every call. */
export const bytesOf = async (id: string) => new Uint8Array(await (await apiBlob(`/api/data/raw/${id}/download`)).arrayBuffer());
/** Only the small copy stays in memory for the pictures of a long chat. */
export const thumbQuery = (id: string) => queryOptions({ queryKey: ['chat-file', 'thumb', id], staleTime: Infinity, retry: false, queryFn: async () => smallCopy(await bytesOf(id)) });
export const pictureQuery = (id: string) => queryOptions({ queryKey: ['chat-file', 'picture', id], staleTime: Infinity, gcTime: 30_000, retry: false, queryFn: async () => pictureUrl(await bytesOf(id)) });
/** The files a stored question was asked with, for writing it again. */
export const filesOf = ({ page }: Pick<ChatTurn, 'page'>): ChatFile[] => page?.kind === 'files' ? page.records.map(({ id, title }) => ({ id, record: id, name: title })) : [];

/** Without the files of records that were deleted for good. One that was never saved is the person's own. */
export function withoutRecords(files: ChatFile[] | undefined, records: readonly string[]) {
  const left = files?.filter(({ record }) => !record || !records.includes(record));
  return left?.length ? left : undefined;
}

/** A file that went away since. */
export const isGone = (error: unknown) => error instanceof ApiError && error.code === 'not_found';
/** What was read before stays while Lumen cannot be reached, but nothing of what was deleted for good, not its name either. */
export const unlessGone = <T>({ data, error }: { data: T | undefined; error: unknown }) => isGone(error) ? undefined : data;
