import { queryOptions, useMutation, useQueryClient } from '@tanstack/react-query';
import type { KeepDays, KeptSound, KeptSounds } from '../voice/types';
import { api } from './api';
import { stillLeft } from './leftovers';
import { decodeBase64, encodeWav } from './lib/voice-pcm';

const PATH = '/api/voice/kept';

/** Recordings that stay on this Mac, newest first. */
export const keptQuery = queryOptions({ queryKey: ['voice-kept'], queryFn: ({ signal }) => api<KeptSounds>(PATH, { signal }), staleTime: 60_000 });

/** Up to half a minute of its sound from this second on, and how long all of it is. `damaged`: what comes after that does not open. */
export async function keptPart(id: string, from: number, signal?: AbortSignal) {
  const { audio, ...rest } = await api<{ audio: string; seconds: number; damaged: boolean }>(`${PATH}/${id}/sound?from=${from}`, { signal });
  return { pcm: decodeBase64(audio), ...rest };
}

/** All of it as one sound file. The browser may keep the parts on its own disk, so an hour does not have to fit in memory. */
export async function keptFile({ id }: Pick<KeptSound, 'id'>, signal?: AbortSignal) {
  const parts: Blob[] = [];
  let samples = 0;
  let damaged = false;
  for (;;) {
    const { pcm, seconds, ...rest } = await keptPart(id, samples / 16_000, signal);
    damaged = rest.damaged;
    if (!pcm.length) break;
    parts.push(new Blob([pcm]));
    samples += pcm.length / 2;
    if (samples >= Math.round(seconds * 16_000)) break;
  }
  return { file: new Blob([encodeWav([], samples * 2), ...parts], { type: 'audio/wav' }), seconds: samples / 16_000, damaged };
}

/** The message with its words was sent. Without an answer the recording stays, only without its message. */
export const linkKept = (ids: readonly string[], chat: string, turn: string) => api(`${PATH}/link`, { method: 'POST', body: { ids, chat, turn } });

export type Removal = { id: string } | { chat: string } | { all: true };
export const removeKept = (what: Removal) => 'id' in what
  ? api<KeptSounds>(`${PATH}/${what.id}`, { method: 'DELETE' })
  : api<KeptSounds>(`${PATH}/delete`, { method: 'POST', body: what });

export function useRemoveKept() {
  const client = useQueryClient();
  return useMutation({ mutationFn: removeKept, onSuccess: (kept) => { stillLeft(kept.waiting); client.setQueryData(keptQuery.queryKey, kept); } });
}

export function useKeepDays() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (days: KeepDays | null) => api<KeptSounds>(`${PATH}/days`, { method: 'POST', body: { days } }),
    onSuccess: (kept) => { stillLeft(kept.waiting); client.setQueryData(keptQuery.queryKey, kept); },
  });
}
