import type { QueryClient } from '@tanstack/react-query';
import { keptQuery, linkKept } from '../voice-kept-api';

/** Kept recordings whose words are in the box of a chat, until that message is sent. */
const placed = new Map<string, string[]>();

export const placeSound = (chat: string, id: string) => void placed.set(chat, [...placed.get(chat) ?? [], id]);
/** A new chat went away unsent, or the next one is here. */
export function moveSounds(from: string, to: string) {
  const ids = placed.get(from);
  if (!ids || from === to) return;
  placed.delete(from);
  placed.set(to, [...placed.get(to) ?? [], ...ids]);
}
export const forgetSounds = (chat: string) => void placed.delete(chat);

/** A message leaves the box. Hears the turn it became, or nothing when it failed and its words wait again. */
export function sendSounds(chat: string, link = linkKept) {
  const ids = placed.get(chat);
  placed.delete(chat);
  return (turn: string | undefined, client: Pick<QueryClient, 'invalidateQueries'>) => {
    if (!ids) return;
    if (turn) return void link(ids, chat, turn).then(() => client.invalidateQueries({ queryKey: keptQuery.queryKey })).catch(() => {});
    placed.set(chat, [...ids, ...placed.get(chat) ?? []]);
  };
}
