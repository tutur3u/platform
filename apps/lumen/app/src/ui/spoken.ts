import { useSyncExternalStore } from 'react';
import { chatSession, heldSession } from './components/conversation-session';
import { appendText, remainingForTranscript } from './components/conversation-text';
import { Dictation, type Said } from './dictation';
import { type CallState, IDLE_CALL } from './lib/voice-call';
import { becomesFile, filesFromText } from './lib/long-paste';
import { forgetSounds, moveSounds, placeSound } from './lib/placed-sounds';
import { followSpeech } from './lib/typed-text';
import type { Clip } from './lib/voice-recording';
import type { SpeechModelId } from '../voice/local-catalog';
import type { Dictation as Engine } from './voice-preferences';

/** What stood in the window for Dictate or Talk when its chat was left. */
export type Kept =
  | { mode: 'dictate'; engine: Engine; clip: Clip; text?: string }
  | { mode: 'dictate'; engine: Engine; clip?: undefined; text: string }
  | KeptTalk;
/** `text` only where the person changed the transcript. `closed` while it is still being saved or its Undo is shown: no row, and nothing waits for it. */
export interface KeptTalk { mode: 'talk'; state: CallState; text?: string; clip?: undefined; closed?: object }
/** A talk whose window is gone. `end` says whether its words stand nowhere else. */
export interface HeldTalk { update: (item: KeptTalk) => void; end: (lost: boolean) => void }

export interface Spoken { dictations: readonly Dictation[]; windows: readonly Kept[] }

const NOTHING: Spoken = { dictations: [], windows: [] };
/** Said in a new chat that was never sent. It waits for the next new one, as typed words do. */
const NEXT = '';
/**
 * What was said in each chat and is not in its message yet. It outlives the page, so looking at another chat or page
 * loses nothing. Memory only: never stored.
 */
const chats = new Map<string, Spoken>();
const listeners = new Set<() => void>();
/** The page of a chat, where its window can open. */
const pages = new Map<string, (item: Kept) => void>();

const isClosed = (item: Kept) => item.mode === 'talk' && Boolean(item.closed);
/** What has a row above the question box. */
export const rows = ({ windows }: Spoken) => windows.filter((item) => !isClosed(item));
const waits = ({ dictations, windows }: Spoken) => windows.some((item) => !isClosed(item)) || dictations.some((item) => item.waiting);
// Quitting, updating or leaving the page asks first, as it does for text that is not saved.
const warn = (event: Event) => event.preventDefault();

/** Deleted chats. Their windows go away after that, and what those held must not come back. */
const gone = new Map<string, ((words: string) => void) | undefined>();

function put(chat: string, next: Spoken) {
  if (!gone.has(chat) && (next.dictations.length || next.windows.length)) chats.set(chat, next);
  else chats.delete(chat);
  changed();
}
/** Windows that hold something which waited in a row before. */
const opened = new Set<object>();
let asks = false;
function changed() {
  const asked = asks;
  asks = opened.size > 0 || [...chats.values()].some(waits);
  if (asks && !asked) window.addEventListener('beforeunload', warn);
  if (!asks && asked) window.removeEventListener('beforeunload', warn);
  for (const listener of [...listeners]) listener();
}
/** While such a window is open. */
export function guardOpened() {
  const it = {};
  opened.add(it);
  changed();
  return () => { opened.delete(it); changed(); };
}

export const spokenIn = (chat: string) => chats.get(chat) ?? NOTHING;
const listen = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};
export const useSpoken = (chat: string) => useSyncExternalStore(listen, () => spokenIn(chat), () => spokenIn(chat));

/** A chat with something said that is not in a message. The next new chat has no ID yet. */
export const spokenChat = () => [...chats].find(([, spoken]) => waits(spoken))?.[0];

/** The one that records or writes in this chat. Otherwise any that listens, so the keys can always stop it. */
export const dictating = (chat: string) => spokenIn(chat).dictations.find((item) => item.current() && item.current()!.name !== 'failed')
  ?? [...chats.values()].flatMap(({ dictations }) => dictations).find((item) => item.listening);

/** The microphone is on, or what was said in a chat on screen is being written down. A chat that was left goes on writing by itself. */
export const speaking = () => [...chats].some(([chat, { dictations }]) =>
  dictations.some((item) => item.listening || (item.current()?.name === 'writing' && pages.has(chat))));

/** Only after a press: this opens the microphone. The words go to this chat, whatever is open when they are there. */
export function dictate(chat: string, model: SpeechModelId, dictation = new Dictation()) {
  const target = targetIn(chat, model, dictation);
  if (target) dictation.start(target);
}

/** Goes on with a recording that was left from before, or dropped by a slip. False when its chat is gone. */
export function recall(chat: string, model: SpeechModelId, said: Said, dictation = new Dictation()) {
  const target = targetIn(chat, model, dictation);
  return Boolean(target && dictation.resume(target, said));
}

/** What was said in Lumen is as long as somebody speaks. More than a message holds goes along as a file, as a long paste does. */
export function placeWords(chat: string, text: string) {
  chatSession(chat).compose((state) => {
    const { draft } = state;
    const files = draft.files ?? [];
    const made = becomesFile(text, remainingForTranscript(draft.text, draft.quote)) ? filesFromText(text, files, 'Lumen') : undefined;
    // Without room for another file all of it stands in the box, which says that it is too long.
    if (made) return { ...state, draft: { ...draft, files: [...files, ...made] } };
    const all = appendText(draft.text, text);
    followSpeech(draft.text, all);
    return { ...state, draft: { ...draft, text: all } };
  });
}

/** The window that asks before anything goes to Google, or a row in the chat while its page is not here. */
export function askGoogle(chat: string, clip: Clip) {
  const item: Kept = { mode: 'dictate', engine: 'cloud', clip };
  const show = pages.get(chat);
  if (show) show(item);
  else keepSpoken(chat, item);
}

function targetIn(chat: string, model: SpeechModelId, dictation: Dictation) {
  // Its page can still show for a moment.
  if (gone.has(chat)) return undefined;
  let last = chat;
  /** Its chat now: a new chat that went away unsent hands it on. Still known right after it is done. */
  const home = () => last = [...chats].find(([, { dictations }]) => dictations.includes(dictation))?.[0] ?? last;
  // One that failed with nothing to keep makes room.
  for (const item of spokenIn(chat).dictations) if (!item.waiting) item.discard();
  put(chat, { ...spokenIn(chat), dictations: [...spokenIn(chat).dictations, dictation] });
  dictation.subscribe(() => {
    const at = home();
    const { dictations, windows } = spokenIn(at);
    if (dictations.includes(dictation)) put(at, { windows, dictations: dictation.current() ? dictations : dictations.filter((item) => item !== dictation) });
  });
  return {
    model,
    may: () => !gone.has(home()),
    room: () => home() === NEXT ? undefined : Number.POSITIVE_INFINITY,
    onText: (text: string) => placeWords(home(), text),
    onKept: (id: string) => placeSound(home(), id),
    onGoogle: (clip: Clip) => askGoogle(home(), clip),
  };
}

/** Only what was said and how it ended: whatever else a talk holds can come from records. */
export const keptTalk = ({ turns, reason, error }: CallState, text?: string): KeptTalk =>
  ({ mode: 'talk', text, state: { ...IDLE_CALL, phase: 'ended', turns, reason, error } });

export function keepSpoken(chat: string, item: Kept) {
  if (gone.has(chat)) {
    item.clip?.done?.();
    const words = wordsOf(item);
    if (words) gone.get(chat)?.(words);
    return;
  }
  put(chat, { ...spokenIn(chat), windows: [...spokenIn(chat).windows, item] });
}

export function dropKept(chat: string, item: Kept) {
  put(chat, { ...spokenIn(chat), windows: spokenIn(chat).windows.filter((other) => other !== item) });
}

/** The person does not want it. */
export function discardKept(chat: string, item: Kept) {
  dropKept(chat, item);
  item.clip?.done?.();
}

/** Opens it in its window again. */
export function openKept(chat: string, item: Kept) {
  const show = pages.get(chat);
  if (!show) return;
  dropKept(chat, item);
  show(item);
}

/**
 * A talk whose window is gone, while its last answer is saved, or closed with X or Escape, for as long as its Undo is
 * shown. It stays among what was said in its chat, so it moves and is forgotten with the rest.
 */
export function closeTalk(chat: string, item: KeptTalk) {
  const closed = {};
  let mine: KeptTalk = { ...item, closed };
  keepSpoken(chat, mine);
  const find = () => {
    for (const [at, { windows }] of chats) for (const found of windows) if (found.mode === 'talk' && found.closed === closed) return { at, found };
    return undefined;
  };
  return {
    here: () => Boolean(find()),
    /** The last words can come late. Not after something was forgotten in it. */
    update(next: KeptTalk) {
      const { at, found } = find() ?? {};
      if (at === undefined || found !== mine) return;
      mine = { ...next, closed };
      put(at, { ...spokenIn(at), windows: spokenIn(at).windows.map((other) => other === found ? mine : other) });
    },
    /** Back in its window where that can open, otherwise as a row in its chat. */
    undo(canOpen: boolean) {
      const { at, found } = find() ?? {};
      if (at === undefined || !found) return;
      const back = keptTalk(found.state, found.text);
      dropKept(at, found);
      keepSpoken(at, back);
      if (canOpen) openKept(at, back);
    },
    forget() {
      const { at, found } = find() ?? {};
      if (at !== undefined && found) dropKept(at, found);
    },
  };
}

/** While a chat is on screen. Closing it closes the microphone; what was said until then is still written down. */
export function showSpoken(chat: string, show: (item: Kept) => void) {
  pages.set(chat, show);
  return () => {
    if (pages.get(chat) === show) pages.delete(chat);
    for (const dictation of spokenIn(chat).dictations) dictation.leave();
  };
}

/** From one chat to another, behind what waits there. */
function move(from: string, to: string) {
  moveSounds(from, to);
  const moved = spokenIn(from);
  if (from === to || moved === NOTHING) return;
  const { dictations, windows } = spokenIn(to);
  put(to, { dictations: [...dictations, ...moved.dictations], windows: [...windows, ...moved.windows] });
  put(from, NOTHING);
}
/** A new chat goes away unsent. */
export const carrySpoken = (chat: string) => move(chat, NEXT);
/** The next new chat is here. */
export function takeSpoken(chat: string) {
  move(NEXT, chat);
  for (const dictation of spokenIn(chat).dictations) dictation.arrive();
}

const wordsOf = (item: Kept) => item.text ?? (item.mode === 'talk' ? item.state.turns.filter((turn) => turn.role === 'user').map((turn) => turn.text.trim()).join('\n') : '');
/** The words among it, for a chat that is gone. */
export const spokenWords = (chat: string) => [
  ...spokenIn(chat).dictations.map((item) => item.words),
  ...rows(spokenIn(chat)).map(wordsOf),
].filter(Boolean).join('\n\n');

export function dropSpoken(chat: string) {
  for (const dictation of [...spokenIn(chat).dictations]) dictation.discard();
  for (const { clip } of spokenIn(chat).windows) clip?.done?.();
  put(chat, NOTHING);
}

/** Its chat was deleted. `onLate` gets the words that stood in its window, which goes away after this. */
export function forgetSpoken(chat: string, onLate?: (words: string) => void) {
  gone.set(chat, onLate);
  forgetSounds(chat);
  dropSpoken(chat);
}

let erased = 0;
/** Tells a talk in its window whether something was deleted for good since it began. */
export const erasures = () => erased;
export const useErasures = () => useSyncExternalStore(listen, erasures);

/**
 * After a record was deleted for good. What the person said stays, unless its chat was deleted as well. An answer in a
 * talk can repeat the record in any words, so answers go, and with them a transcript that was changed by hand.
 */
export function forgetErasedSpoken(deleted: readonly string[]) {
  erased += 1;
  for (const chat of deleted) forgetSpoken(chat);
  for (const chat of [...chats.keys()]) {
    const { dictations, windows } = spokenIn(chat);
    put(chat, { dictations, windows: windows.flatMap((item): Kept[] => {
      if (item.mode !== 'talk') return [item];
      const turns = item.state.turns.filter((turn) => turn.role === 'user');
      return turns.length ? [{ ...keptTalk({ ...item.state, turns }), closed: item.closed }] : [];
    }) });
  }
  changed();
}

export const viewsChat = (chat: string) => Boolean(heldSession(chat)?.viewed);
