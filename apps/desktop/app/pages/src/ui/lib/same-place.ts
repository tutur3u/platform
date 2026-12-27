import { useEffect } from 'react';
import type { ChatDetail } from '../../chat/types';
import { api } from '../api';
import { openBubble } from '../bubble';
import { type KeptWindow, keptWindow, showAgain } from '../window-chat';

declare global { interface Window { lumenPlace?: () => Place } }

type Part = string | number | boolean;
/** How far one area was scrolled. A chat goes by its message, as the text above it can take another height. */
export interface Spot { area: keyof typeof AREAS; index: number; top: number; left: number; turn?: { id: string; at: number } }
/** Where the person is: only addresses, IDs and positions, never what is written there. */
export interface Place { path: string; hash: string; parts: Record<string, Part>; spots: Spot[]; chat?: KeptWindow }

const AREAS = {
  page: 'main',
  record: '[data-record-scroll]',
  chat: '[data-chat-viewport]',
  settings: '.settings-shell-scroll',
  list: '[data-keeps-scroll]',
};
const AT_END = 24;
/** How often the position is set again while the page still loads, and how long it has to stay before that ends. */
const EVERY = 100;
const STEADY = 8;
const LONGEST = 100;

const pageOf = (hash: string) => /^#(\/[^?]*)/.exec(hash)?.[1];
const inChat = (hash: string) => pageOf(hash) === '/chat';

const parts = new Map<string, Part>();
/** Tells an update what this page would forget, as long as the page is open. */
export function useKept(key: string, value: Part | undefined) {
  useEffect(() => {
    if (value === undefined) return;
    parts.set(key, value);
    return () => { parts.delete(key); };
  }, [key, value]);
}

let before: Place | undefined;
/** What this page had open before the restart, once. Another version may have kept something else under this name. */
export function kept(key: string, like: string): string | undefined;
export function kept(key: string, like: number): number | undefined;
export function kept(key: string, like: boolean): boolean | undefined;
export function kept(key: string, like: Part): Part | undefined {
  // Once another page is open, the place from before no longer matters.
  if (before && pageOf(location.hash) !== pageOf(before.hash)) before = undefined;
  if (!before) return undefined;
  const found = before.parts[key];
  delete before.parts[key];
  return typeof found === typeof like ? found : undefined;
}
/** Whether the chat opens in its middle, so it must not go to its end first. */
export const opensMidway = () => Boolean(before && inChat(location.hash) && inChat(before.hash) && before.spots.some(({ area }) => area === 'chat'));

const areas = (area: Spot['area']) => [...document.querySelectorAll<HTMLElement>(AREAS[area])];

function spots(): Spot[] {
  const chat = inChat(location.hash);
  return (Object.keys(AREAS) as Spot['area'][]).flatMap((area) => areas(area).flatMap((box, index): Spot[] => {
    const { scrollTop: top, scrollLeft: left } = box;
    if (area !== 'chat') return top || left ? [{ area, index, top, left }] : [];
    // A chat opens at its end by itself, and the small window always does.
    if (!chat || box.scrollHeight - box.clientHeight - top < AT_END) return [];
    const edge = box.getBoundingClientRect().top;
    const turn = [...box.querySelectorAll<HTMLElement>('[data-chat-turn]')].find((item) => item.getBoundingClientRect().bottom > edge);
    return [{ area, index, top, left, ...(turn && { turn: { id: turn.dataset.chatTurn!, at: turn.getBoundingClientRect().top - edge } }) }];
  }));
}

/** What Lumen's shell keeps while an update restarts it. */
export function placeNow(): Place {
  // The link of a chat without a message ends with this window.
  const hash = /^#\/chat\?.*\bthread=draft-/.test(location.hash) ? '#/chat' : location.hash;
  return { path: location.pathname, hash, parts: Object.fromEntries(parts), spots: spots(), chat: keptWindow() };
}

const text = (value: unknown, most: number): value is string => typeof value === 'string' && value.length <= most;
const whole = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
/** The place another version kept. Anything it cannot use counts as nothing. */
export function readPlace(value: unknown): Place | undefined {
  const found = value as Partial<Place> | null | undefined;
  if (!found || typeof found !== 'object' || !text(found.path, 200) || !text(found.hash, 20_000) || !pageOf(found.hash)) return undefined;
  const chat = found.chat;
  return {
    path: found.path, hash: found.hash,
    parts: Object.fromEntries(Object.entries(found.parts ?? {}).filter(([, part]) => ['string', 'number', 'boolean'].includes(typeof part))),
    spots: (Array.isArray(found.spots) ? found.spots : []).filter((spot) => spot && Object.hasOwn(AREAS, spot.area) && whole(spot.index) && whole(spot.top) && whole(spot.left)
      && (!spot.turn || (text(spot.turn.id, 100) && whole(spot.turn.at)))),
    ...(chat && typeof chat === 'object' && { chat: { open: chat.open === true, ...(chat.earlier === true && { earlier: true }), ...(text(chat.thread, 100) && { thread: chat.thread }),
      turns: (Array.isArray(chat.turns) ? chat.turns : []).filter((id) => text(id, 100)) } }),
  };
}

/** Sets one area to its place. False while the page is still too short or not there yet. */
function set({ area, index, top, left, turn }: Spot): boolean {
  const box = areas(area)[index];
  if (!box) return false;
  const message = turn && box.querySelector<HTMLElement>(`[data-chat-turn="${CSS.escape(turn.id)}"]`);
  const to = message ? box.scrollTop + message.getBoundingClientRect().top - box.getBoundingClientRect().top - turn.at : top;
  if (Math.abs(box.scrollTop - to) > 1) box.scrollTop = to;
  if (Math.abs(box.scrollLeft - left) > 1) box.scrollLeft = left;
  return Math.abs(box.scrollTop - to) <= 1 && Math.abs(box.scrollLeft - left) <= 1;
}

/** Scrolls back while the page loads, and lets go at the first touch. Behind another app a page draws nothing, so that time does not count. */
function scrollBack(place: Place) {
  let steady = 0;
  let turns = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const touches = ['wheel', 'pointerdown', 'keydown', 'touchstart'] as const;
  const stop = () => {
    clearTimeout(timer);
    for (const touch of touches) window.removeEventListener(touch, stop, true);
    place.spots = [];
  };
  const turn = () => {
    if (pageOf(location.hash) !== pageOf(place.hash)) return stop();
    const there = place.spots.map(set).every(Boolean);
    const drawn = document.visibilityState === 'visible';
    if (drawn) { turns += 1; steady = there ? steady + 1 : 0; }
    if (steady >= STEADY || turns >= LONGEST) return stop();
    timer = setTimeout(turn, EVERY);
  };
  for (const touch of touches) window.addEventListener(touch, stop, { capture: true, passive: true });
  timer = setTimeout(turn, EVERY);
}

type Shell = { place?(): Promise<unknown> };
/** After an update, opens what was open before it. Runs before the first page is drawn. False when there is nothing to go back to. */
export async function goBack(): Promise<boolean> {
  window.lumenPlace = placeNow;
  const shell = (window as Window & { lumenDesktop?: Shell }).lumenDesktop;
  const place = readPlace(await shell?.place?.().catch(() => undefined));
  if (!place || place.path !== location.pathname) return false;
  before = place;
  history.replaceState(null, '', place.path + place.hash);
  scrollBack(place);
  const { chat } = place;
  if (chat?.open) openBubble();
  if (chat?.thread && chat.turns.length) void api<ChatDetail>(`/api/chat/${encodeURIComponent(chat.thread)}`).then((detail) => showAgain(chat, detail), () => undefined);
  return true;
}
