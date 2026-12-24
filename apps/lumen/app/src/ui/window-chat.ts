import { type QueryClient, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { toast } from '@tuturuuu/ui/sonner';
import { useEffect, useRef, useSyncExternalStore } from 'react';
import { type ChatDetail, type ChatThread, observedChat } from '../chat/types';
import { askChoice } from '../generate/chosen-model';
import type { AskPick } from '../chat-asks/types';
import { writtenIn } from '../chat-asks/words';
import { sentAsk } from './lib/ask-drafts';
import type { AddedSince, Keep } from '../chat-changes/added-since';
import type { PageRef } from '../chat-page/types';
import type { Erased } from '../data/erase-types';
import { type Captured, LIBRARY } from '../mind/types';
import { api, ApiError } from './api';
import type { ChatTag } from '../chat-tags/types';
import { type BoxTag, withoutNames } from './lib/box-tags';
import { addBubbleFiles, addBubbleTags, addingTo, addToDraft, bubbleDraft, bubbleFiles, bubbleOpen, endAdding, isAdding, isLarge, openAbout, openAdding, openBubble } from './bubble';
import { FILE_LIMITS, type PicturesTold } from '../chat-files/types';
import type { ChatScope } from '../chat/types';
import { type AddProblem, type ChatFile, readFiles, saveFiles, takesFiles, whileReading, withoutRecords } from './chat-files';
import { chatQuery, type Destination, needsStudioReview } from './chat-api';
import { type ChatSession, chatSession, type SessionState } from './components/conversation-session';
import type { Answers } from './components/question-added';
import { composeQuestion, excerpt, QUESTION_LIMIT, splitQuestion } from './components/conversation-text';
import { studioQuery } from './components/studio/api';
import { addedIn } from './components/undo-kept';
import { useI18n } from './i18n';
import { openDraft } from './lib/chat-entry';
import { addGroups } from './lib/adding-files';
import { askAboutCode } from './lib/dropped-code';
import { leftOut } from './lib/left-out';
import { chatLink } from './lib/chat-kept';
import { type Dropped, type Group, splitDropped } from './lib/dropped-items';
import { withStored } from './lib/stored-items';
import { modelNow, stillTheModel, type WindowChoice, type WindowModel } from './lib/window-model';
import { addFile, capture, captureHeard, isZip, useMindChanged } from './mind-api';
import { collectionsQuery, undoNew } from './queries';
import { settingsQuery } from './settings-api';

export type SaveKind = Exclude<Captured['kind'], 'ask'>;
/** A folder or zip that is read on its own, or files that go in one after another. */
export interface AddedSource { kind: 'folder' | 'zip' | 'files'; source?: string; name: string; record?: undefined; /** The dataset the chat was about. Files don't go there. */ dataset?: string; /** Once all of them went in. */ counts?: { added: number; unread: number; cut: number } }
export type Saved = Captured | AddedSource | { kind: 'file'; record?: Captured['record']; cut?: boolean; /** The same file was there before, so it is not this message's to take back. */ existed?: boolean };

/** One thing sent from the window. A question also has a message in the window's chat, under the same ID until it is answered. */
export interface WindowItem {
  id: string;
  text: string;
  state: 'working' | 'done' | 'failed';
  saved?: Saved;
  asked?: boolean;
  /** A question with a quote above it, kept as a note since. */
  quotes?: boolean;
  /** Why Undo left it as it is: what somebody added to it since. */
  added?: AddedSince[];
  /** It stays with that, and only what was saved in it was taken back. */
  kept?: boolean;
  /** The record these words were saved as, before they were asked instead. */
  record?: string;
  /** What its chip showed when this was sent. Trying again uses the same. */
  page?: PageRef;
  /** What the person tagged for it. */
  tags?: BoxTag[];
  /** Sent with it. Once saved they are only known by their records. */
  files?: ChatFile[];
  /** What was chosen on the card of the message before. */
  answers?: AskPick[];
  /** Who gets the pictures among them, as it stood above Send. */
  pictures?: PicturesTold;
  /** The stored answer. */
  turnId?: string;
  error?: string;
  /** Asked on the Chat page and still being answered there. */
  adopted?: boolean;
  /** The answer this one was to take the place of, when it failed on the Chat page. */
  replace?: string;
}

/**
 * `visit` counts the conversations opened here, so an answer that belongs to one of them never lands in the next.
 * An `earlier` chat was opened from the list. Like on the Chat page it goes on with its own model, or the one picked for it since.
 */
export interface WindowState { items: WindowItem[]; thread?: string; visit?: number; earlier?: boolean; model?: Destination;
  /** The words the next question replies to, in this chat. */
  quote?: string }

// Kept outside the page: the window is gone while Chat is open, and what was said in it is not. Memory only.
let state: WindowState = { items: [] };
const listeners = new Set<() => void>();
const update = (change: Partial<WindowState>) => {
  state = { ...state, ...change };
  for (const listener of [...listeners]) listener();
};
const watch = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
const read = () => state;
const patch = (id: string, change: Partial<WindowItem>) =>
  update({ items: state.items.map((item) => item.id === id ? { ...item, ...change } : item) });
/** Replies to a message with the next question, or no longer. */
export const setQuote = (quote?: string) => update({ quote });
const removeItem = (id: string) => update({ items: state.items.filter((item) => item.id !== id) });
/** Covers what happens before the reply itself, which the session stops. */
interface Start { controller: AbortController; visit?: number; thread?: string; quotes: boolean; record?: string; files?: ChatFile[];
  /** Its session has it now, and stops it by itself. */
  sent?: boolean;
  /** Something was deleted for good meanwhile. `gone` with its chat or as the record it was; `stopped` leaves the person's own words and other files. */
  erased?: 'gone' | 'stopped' }
const starts = new Set<Start>();
/** How often something was deleted for good, for what was taken along before the last time. */
let deletions = 0;
/** IDs only, for what is still on its way. */
const erasedRecords = new Set<string>();
/** A question without what it quotes, so only the person's own words. A note is theirs as a whole, also where they quote in it. */
const ownWords = ({ text, asked, quotes, answers }: Pick<WindowItem, 'text' | 'asked' | 'quotes' | 'answers'>) => answers ? writtenIn({ question: text, activity: { answers } }) : asked || quotes ? splitQuestion(text).text : text;
const startsHere = () => [...starts].filter(({ visit, sent }) => !sent && visit === state.visit);
/**
 * What is left after records were deleted for good: not the words saved as one of them, no failed question, and no
 * question of a chat deleted with it. A quote can repeat a record in any words, so it goes from every other question.
 * A note that could not be saved is the person's own draft, so it stays. A question keeps the ID of what it was about: it
 * is not asked again without that, and shows that it is gone.
 */
export function withoutErased({ items, thread, ...rest }: WindowState, { records, chats }: Erased): WindowState {
  const gone = Boolean(thread && chats.includes(thread));
  return { ...rest, ...(gone && rest.earlier && { earlier: undefined, model: undefined }), thread: gone ? undefined : thread,
    items: items.filter(({ saved, asked, state, record }) => ![saved?.record?.id, record].some((id) => id && records.includes(id)) && !(asked && (gone || state === 'failed')))
      // What Undo said names other entries.
      .map((item) => item.added ? { ...item, added: undefined } : item)
      .map((item) => ownWords(item) === item.text && !item.files && !item.tags ? item : { ...item, text: ownWords(item), ...(item.files && { files: withoutRecords(item.files, records) }),
        ...(item.tags && { tags: withoutNames(item.tags, records, item.text) }) }) };
}
/** Whether a note could not be saved. It exists only here, unlike a file, and a question can be asked again. */
export const unsavedNote = () => state.items.some((item) => item.state === 'failed' && item.asked === false);
/** The small window as an update keeps it: which answers it shows, not their words. What it saved is in Lumen's data already. */
export interface KeptWindow { open: boolean; thread?: string; turns: string[]; earlier?: boolean }
export function keptWindow(): KeptWindow | undefined {
  const turns = state.items.flatMap((item) => item.asked && item.state === 'done' && item.turnId ? [item.turnId] : []);
  return bubbleOpen() || turns.length ? { open: bubbleOpen(), turns, ...(turns.length && { thread: state.thread, ...(state.earlier && { earlier: true }) }) } : undefined;
}
/** Shows those answers again, unless something new was sent meanwhile. */
export function showAgain({ turns, earlier }: KeptWindow, { thread, turns: stored }: ChatDetail) {
  if (state.items.length || state.thread) return;
  const items = stored.filter((turn) => turns.includes(turn.id)).map((turn): WindowItem => ({ id: turn.id, text: turn.question, state: 'done', asked: true, turnId: turn.id }));
  if (items.length) update({ items, thread: thread.id, earlier });
}
export function forgetErasedItems(erased: Erased) {
  deletions++;
  for (const id of erased.records) erasedRecords.add(id);
  // A question on its way to a deleted chat would otherwise start a new one, and its quote would still reach the model.
  for (const start of starts) {
    const { length = 0 } = start.files ?? [];
    start.files = withoutRecords(start.files, erased.records);
    if ((start.thread && erased.chats.includes(start.thread)) || (start.record && erased.records.includes(start.record))) start.erased = 'gone';
    else if (start.quotes || start.sent || length !== (start.files?.length ?? 0)) start.erased ??= 'stopped';
    if (start.erased) start.controller.abort();
  }
  // The words in the box may be from what was deleted, and nobody can tell from them.
  update({ ...withoutErased(state, erased), quote: undefined });
}
/** The words, files and tags of a message that was not sent wait in the box again, which says when a tagged record is gone. */
export function giveBack({ text, files, tags, asked }: Pick<WindowItem, 'text' | 'files' | 'tags' | 'asked'>) {
  // A file that was only to be saved has its name as text.
  if (text && !(files?.length && !asked)) addToDraft(text, asked);
  if (files?.length) addBubbleFiles(files);
  if (tags?.length) addBubbleTags(withoutNames(tags, [...erasedRecords], bubbleDraft()));
}
const dropFailed = (session: ChatSession, ids: string[]) =>
  session.compose((composer) => ({ ...composer, failures: composer.failures.filter((message) => !ids.includes(message.id)) }));
/**
 * Before the window shows another chat, what nothing leads back to goes into the box, without a quote from this one: a note
 * or file that was not saved, and a question that failed. A failed question may wait in its chat, but only a chat with an answer is in the list.
 */
function keepWords() {
  const session = state.thread ? chatSession(state.thread) : undefined;
  // Also when it was opened from the list, which shows a new chat as long as its first question is answered.
  const listed = state.items.some((item) => item.turnId);
  const waiting = listed ? session?.read().composer.failures.map((message) => message.id) ?? [] : [];
  // A zip is still where it came from, so its name is no question.
  const words = state.items.filter((item) => item.state === 'failed' && item.asked !== undefined && !waiting.includes(item.id));
  for (const item of words) giveBack({ ...item, text: ownWords(item) });
  if (session && words.length) dropFailed(session, words.map((item) => item.id));
}
/** Begins a new chat. The words that wait in the box stay. */
export function newWindowChat() {
  keepWords();
  endAdding();
  update({ items: [], thread: undefined, visit: (state.visit ?? 0) + 1, earlier: undefined, model: undefined, quote: undefined });
}
/** A new chat beside whatever is shown. It keeps the size of a window that is open. */
export function startChat() {
  newWindowChat();
  openBubble();
}
/** A new chat, large, about one item. Nothing is sent. */
export function chatAbout(tag: ChatTag) {
  newWindowChat();
  openAbout(tag);
}
/** A new chat, large, for adding something. The project is the one that is open. */
export function addWithChat(dataset?: string) {
  newWindowChat();
  openAdding(dataset);
}
/** A chat for one dataset reads it and the files that are added here, and nothing else. */
export function addingScope(dataset: string | undefined, library: boolean): ChatScope {
  if (!dataset) return { kind: 'all' };
  return { kind: 'collections', ids: [dataset, ...(library && dataset !== LIBRARY ? [LIBRARY] : [])] };
}
/** Chats that were made for a dataset before there was a Library, and which one. The first file that is added to such a chat brings Library along. */
const withoutLibrary = new Map<string, string>();
/** Whether the large chat for adding is in sight, where files and folders go straight in. Closed or small, it is a chat like any other. */
const addingHere = () => isAdding() && isLarge();
/** What a chat that was opened to add to one dataset will read, before it is made. */
export function useAddingScope(adding: { dataset?: string } | undefined) {
  const collections = useQuery(collectionsQuery).data;
  return adding?.dataset ? addingScope(adding.dataset, Boolean(collections?.some(({ id }) => id === LIBRARY))) : undefined;
}
/** Shows a chat from the list. An answer that is being written goes on, and is said when it is ready. */
export function showChat(id: string) {
  if (id === state.thread) return;
  keepWords();
  endAdding();
  update({ items: [], thread: id, visit: (state.visit ?? 0) + 1, earlier: true, model: undefined, quote: undefined });
}

/** The model an earlier chat goes on with. Nothing for the window's own chat, which follows the choice for Ask. */
export function useKeptModel(): WindowChoice | undefined {
  const { thread, earlier, model } = useSyncExternalStore(watch, read);
  const stored = useQuery({ ...chatQuery(thread ?? ''), enabled: Boolean(thread && earlier) }).data;
  return earlier ? keptModel(model, stored) : undefined;
}
function keptModel(model: Destination | undefined, detail: ChatDetail | undefined): WindowChoice | undefined {
  const { provider, model: name } = model ?? (detail?.turns.length ? detail.thread : { provider: null, model: null });
  return provider ? { provider, model: name ?? '' } : undefined;
}

const nothing = () => () => {};
const idle: SessionState = { composer: { draft: { text: '' }, failures: [] } };

/** What the small window shows and does. Its questions are an ordinary chat, answered the way the Chat page does it. */
/** Under this name files are read for the box of the window. */
export const WINDOW = 'window';
export function useWindowChat(target: WindowModel) {
  const { t, language, errorMessage } = useI18n();
  const client = useQueryClient();
  const navigate = useNavigate();
  const changed = useMindChanged();
  const { items, thread, visit, earlier, quote } = useSyncExternalStore(watch, read);
  const session = thread ? chatSession(thread) : undefined;
  const reply = useSyncExternalStore(session?.watch ?? nothing, session?.read ?? (() => idle));
  const query = useQuery({ ...chatQuery(thread ?? ''), enabled: Boolean(thread) });
  const gone = query.error instanceof ApiError && query.error.code === 'not_found';
  useEffect(() => {
    // The chat was deleted on the Chat page, with its answers.
    if (gone && !startsHere().length) update({ thread: undefined, earlier: undefined, model: undefined, quote: undefined, items: state.items.filter((item) => !item.asked) });
  }, [gone]);
  const stored = query.data;
  useEffect(() => {
    if (!stored || stored.thread.id !== state.thread) return;
    const next = withStored(state.items, stored.turns, reply);
    if (next !== state.items) update({ items: next });
  }, [stored, reply, items]);
  const latest = useRef(target);
  latest.current = target;

  /** The conversation a question belongs to, and what was in sight when it was sent. Both stay, whatever is opened after that. */
  function here() {
    const { visit, thread, earlier, model } = state;
    const seen = thread && earlier ? client.getQueryData<ChatDetail>(chatQuery(thread).queryKey) : undefined;
    return { visit, thread, earlier, dataset: addingTo(), seen, kept: earlier ? keptModel(model, seen) : undefined, shown: latest.current };
  }

  /** Where it was sent, or, once another chat is open, as a message and with its words back in the box. */
  function fail(id: string, text: string, error?: string, files?: ChatFile[], tags?: BoxTag[], asked = true) {
    if (state.items.some((item) => item.id === id)) return patch(id, { state: 'failed', error });
    giveBack({ text, files, tags, asked });
    if (error) toast.error(error, { description: excerpt(text, 80) });
  }

  async function ask({ id, text: question, page, tags: chosen, files, pictures, answers, turnId, replace: before, record }: Pick<WindowItem, 'id' | 'text' | 'page' | 'tags' | 'files' | 'pictures' | 'answers' | 'turnId' | 'replace' | 'record'>, from = here()) {
    const { shown, seen, kept } = from;
    let [words, tags] = [ownWords({ text: question, asked: true, answers }), chosen];
    // Both stay when it fails: without them the next try would be a new message, and a card's words in it the person's own.
    const replace = turnId ?? before;
    patch(id, { state: 'working', saved: undefined, record, asked: true, turnId: undefined, error: undefined, replace, ...(answers && { text: question, answers }) });
    // Without the chat in sight nobody knows its model or what it may read.
    if (from.earlier && !seen) return fail(id, words, t('large.changed'), files, tags);
    if (question.length > QUESTION_LIMIT) return fail(id, words, t('bubble.long'), files, tags);
    const start: Start = { controller: new AbortController(), visit: from.visit, thread: from.thread, quotes: words !== question, record, files };
    /** Once another chat is open, nothing comes back of a question the person stopped, or whose chat was deleted for good. */
    const lose = (error?: string) => {
      const back = start.erased ? start.erased === 'stopped' : Boolean(error);
      if (back || state.items.some((item) => item.id === id)) fail(id, words, error, start.files, tags);
    };
    const { signal } = start.controller;
    starts.add(start);
    const stopped = new Promise<never>((_, reject) => { signal.addEventListener('abort', () => reject(new ApiError('cancelled')), { once: true }); });
    try {
      // Asked again now: nothing leaves, not even the chat's own start, before a model somebody picked is known to be there.
      const { found } = await Promise.race([modelNow(client, undefined, kept), stopped]);
      if (found.state === 'unavailable') return lose(t('bubble.modelGone', { name: found.name }));
      if (found.state !== 'ready') return lose(t('bubble.needsModel'));
      const model = { provider: found.provider.id, model: found.model };
      // The header named something else when this was sent. Let the new one be seen first.
      const named = shown.state === 'ready' ? { provider: shown.provider.id, model: shown.model } : shown.state === 'unavailable' ? { provider: shown.provider?.id, model: shown.name } : model;
      if (named.provider !== model.provider || named.model !== model.model) return lose(t('bubble.modelChanged', { name: model.model }));
      let chat = from.thread;
      let detail: ChatDetail | undefined;
      if (chat) detail = await client.fetchQuery({ ...chatQuery(chat), staleTime: 0 }).catch((error) => {
        if (error instanceof ApiError && error.code === 'not_found') return undefined;
        throw error;
      });
      // As on the Chat page: what an earlier chat may read was changed elsewhere, so it is shown before anything goes out.
      if (seen && detail && (JSON.stringify(seen.thread.scope) !== JSON.stringify(detail.thread.scope) || (detail.thread.linked && !seen.thread.linked) || needsStudioReview(seen.studio, detail.studio))) {
        return lose(t('large.changed'));
      }
      if (!detail && from.earlier) return lose(errorMessage(new ApiError('not_found')));
      const hasLibrary = async (staleTime?: number) => (await client.fetchQuery({ ...collectionsQuery, ...(staleTime === undefined ? {} : { staleTime }) })).some((item) => item.id === LIBRARY);
      /** The first file makes Library. It is saved first, so this chat can be limited to the dataset and Library. */
      const makeLibrary = async () => {
        await Promise.race([saveFiles(client, files!, language, signal), stopped]);
        return hasLibrary(0);
      };
      if (!detail) {
        let library = Boolean(from.dataset) && await hasLibrary();
        if (from.dataset && files?.length && !library) library = await makeLibrary();
        chat = (await api<ChatThread>('/api/chat', { method: 'POST', body: { scope: addingScope(from.dataset, library) }, signal })).id;
        if (from.dataset && !library) withoutLibrary.set(chat, from.dataset);
        start.thread = chat;
        // Another chat may have been opened meanwhile. This question still gets its own.
        if (state.visit === from.visit) update({ thread: chat });
        detail = await client.fetchQuery(chatQuery(chat));
      } else if (files?.length && !takesFiles(detail.thread.scope)) {
        // It said that files go to Library. Only the scope it was made with is widened, never one the person chose since.
        const made = withoutLibrary.get(chat!);
        const asMade = ({ thread }: ChatDetail) => JSON.stringify(thread.scope) === JSON.stringify(addingScope(made, false));
        const now = () => client.fetchQuery({ ...chatQuery(chat!), staleTime: 0 });
        if (made && asMade(detail) && await makeLibrary()) {
          // Saving a file can take long, and the person may have chosen something else meanwhile.
          detail = await now();
          if (asMade(detail)) {
            await api<ChatThread>(`/api/chat/${chat}`, { method: 'PATCH', body: { scope: addingScope(made, true) }, signal });
            withoutLibrary.delete(chat!);
            detail = await now();
          }
        }
      }
      if (files?.length && !takesFiles(detail.thread.scope)) return lose(t('files.scope'));
      // Switched off since: nothing about the page leaves the browser any more.
      const allowed = client.getQueryData(settingsQuery.queryKey)?.values['chat.page'] === true;
      if (signal.aborted) return lose();
      start.sent = true;
      const current = chatSession(chat!);
      const failed = current.read().composer.failures.some((item) => item.id === id);
      const outcome = await current.send(client, {
        id, question, record, thinking: 'standard', ...model, locale: language, observed: observedChat(detail),
        replace: detail.turns.some((turn) => turn.id === replace) ? replace : undefined,
        page: allowed ? page : undefined, tags, files, pictures, answers,
        ...(kept ? { chosen: chosenNow(client) } : { check: () => stillTheModel(client, model) }),
        from: failed ? { kind: 'failed', id } : { kind: 'turn' },
      });
      if (answers && outcome?.state === 'stale') {
        // The card takes no answer any more, so trying again cannot help. What the person wrote waits in the box, where an update sees it.
        update({ items: state.items.filter((item) => item.id !== id) });
        if (words) addToDraft(words, true);
        return void toast.error(errorMessage(outcome.error));
      }
      // More may have been written to it on its way.
      if (outcome && outcome.state !== 'done' && outcome.question) [words, tags] = [splitQuestion(outcome.question).text, outcome.tags && [...outcome.tags]];
      if (outcome?.state === 'done') patch(id, { state: 'done', turnId: current.read().freshTurnId });
      else if (start.erased) {
        // Its words go back into the box, so they do not wait in its chat as well.
        if (!state.items.some((item) => item.id === id)) dropFailed(current, [id]);
        return lose();
      }
      else {
        // It never left: its chat was opened again meanwhile and is answering another question.
        const error = !outcome ? t('bubble.answering') : outcome.error === undefined ? undefined : errorMessage(outcome.error);
        const waits = current.read().composer.failures.some((message) => message.id === id);
        // Another chat is open. A question that is not kept in its chat, or in one that is not in the list, would be gone.
        if (!state.items.some((item) => item.id === id) && !(waits && (detail.turns.length || current.viewed))) {
          if (waits) dropFailed(current, [id]);
          return waits || error ? fail(id, words, error, start.files, tags) : undefined;
        }
        patch(id, { state: 'failed', error });
      }
      if (current.viewed || !outcome) return;
      const failure = outcome.state === 'done' ? undefined : outcome.error;
      const back = {
        description: excerpt(words, 80),
        action: { label: t('conversation.openChat'), onClick: () => void navigate({ to: '/chat', search: { thread: chatLink(chat!, !detail.turns.length && Boolean(failure)) } }) },
      };
      if (failure !== undefined) toast.error(errorMessage(failure), back);
      else if (outcome.state === 'done') toast(t('conversation.replyReady'), back);
    } catch (error) {
      lose(signal.aborted ? undefined : errorMessage(error));
    } finally {
      starts.delete(start);
    }
  }

  async function save(item: Pick<WindowItem, 'id' | 'text' | 'page' | 'quotes' | 'record'>, as?: SaveKind) {
    const { id, text, page, record } = item;
    // Sorting takes a moment. A question goes to the chat and the model that were in sight when it was sent.
    const from = here();
    patch(id, { state: 'working', asked: false, record, error: undefined });
    try {
      const saved = await (item.quotes || record ? captureHeard(client, text, as) : capture(text, as));
      if (saved.kind === 'ask') return void await ask({ id, text, page, record }, from);
      if (state.items.some((item) => item.id === id)) patch(id, { state: 'done', saved, record: undefined });
      else toast(t(`bubble.kind.${saved.kind}`), { description: excerpt(ownWords(item), 80) });
      if (saved.kind === 'memory') void client.invalidateQueries({ queryKey: studioQuery.queryKey });
      void changed();
    } catch (error) {
      // Deleted for good on the way: these were its words.
      if (record && erasedRecords.has(record)) return;
      fail(id, ownWords(item), errorMessage(error), undefined, undefined, false);
    }
  }

  /** Files without a question are only saved. */
  async function saveOnly(item: WindowItem) {
    patch(item.id, { state: 'working', error: undefined });
    try {
      const [added] = await saveFiles(client, item.files!, language);
      const { record, title, collectionId } = added!.original;
      patch(item.id, { state: 'done', saved: { kind: 'file', record: { id: record, title, collectionId }, cut: added!.cut, existed: added!.existed } });
      void changed();
    } catch (error) {
      if (state.items.some(({ id }) => id === item.id)) return patch(item.id, { state: 'failed', error: errorMessage(error) });
      // Another chat is open by now, and the file is nowhere else.
      giveBack(item);
      toast.error(errorMessage(error), { description: item.text });
    }
  }

  const showSaved = (saved: AddedSource[]) => update({ items: [...state.items, ...saved.map((saved): WindowItem => ({ id: crypto.randomUUID(), text: saved.name, state: 'done', saved: { ...saved, dataset: addingTo() } }))] });
  /** Many files, one after another. It can take long, so the conversation goes on meanwhile. */
  async function addMany(group: Group, visit: number | undefined) {
    const name = group.name ?? t('many.files');
    const out = leftOut(group, name, t);
    for (const said of out) toast.warning(said, { duration: 30_000 });
    if (!group.files.length && !group.code) { if (!out.length) toast.info(`${name}: ${t('read.nothing')}`); return; }
    const id = crypto.randomUUID();
    const dataset = addingTo();
    if (state.visit === visit) update({ items: [...state.items, { id, text: name, state: 'done', saved: { kind: 'files', name, dataset } }] });
    askAboutCode([group]);
    try {
      const { added, unread, cut } = await addGroups([group]);
      const counts = { added, unread: unread.length, cut: cut.length };
      if (state.items.some((item) => item.id === id)) patch(id, { saved: { kind: 'files', name, dataset, counts } });
      else toast.success(t('auto.uploaded', { n: added }), { description: name });
    } catch (error) {
      if (state.items.some((item) => item.id === id)) patch(id, { state: 'failed', saved: undefined, error: errorMessage(error) });
      else toast.error(errorMessage(error), { description: name });
    } finally {
      void changed();
    }
  }

  /** Lumen looks at what was added since, not this page: it deletes only what is as it was saved. */
  async function takeBack({ saved }: WindowItem, keep?: Keep) {
    if (saved?.record) await undoNew(saved.record.id, keep);
    else if (saved && 'memoryId' in saved && saved.memoryId) {
      await api(`/api/studio/entries/${saved.memoryId}/undo-new`, { method: 'POST', body: {} });
      void client.invalidateQueries({ queryKey: studioQuery.queryKey });
    }
    await changed();
  }
  /** It stays, with why. */
  function stays({ id }: WindowItem, error: unknown) {
    const added = addedIn(error) ?? undefined;
    patch(id, { state: 'done', added });
    // Another chat is open by now, or it is about something else.
    if (!added || !state.items.some((item) => item.id === id)) toast.error(errorMessage(error));
  }
  const forget = (id: string) => { if (session) dropFailed(session, [id]); };

  return {
    items, thread, session, reply, quote, turns: stored?.turns, visit, earlier, detail: stored, error: query.error && !gone ? errorMessage(query.error) : undefined,
    reload: () => void query.refetch(),
    /** For an earlier chat, on the Chat page as well. The choice for Ask stays as it is. */
    async choose(provider: string, model: string) {
      const id = state.thread!;
      update({ model: { provider, model } });
      try {
        const thread = await api<ChatThread>(`/api/chat/${id}`, { method: 'PATCH', body: { provider, model } });
        client.setQueryData<ChatDetail>(chatQuery(id).queryKey, (cached) => cached && { ...cached, thread });
      } catch (error) { toast.error(errorMessage(error)); }
      // The list also knows the model of each chat.
      void client.invalidateQueries({ queryKey: ['chats'] });
    },
    busy: items.some((item) => item.state === 'working'),
    /** Saving takes a moment and is undone afterwards; only an answer can be stopped. */
    stoppable: items.some((item) => item.state === 'working' && item.asked),
    /** Until its first answer is stored the chat is a draft of this window. */
    openFull: () => void navigate({ to: '/chat', search: { thread: thread && (query.data?.turns.length ? thread : openDraft(thread)) } }),
    submit(text: string, page?: PageRef, files: ChatFile[] = [], pictures?: PicturesTold, { tags = [], question = false }: { tags?: BoxTag[]; /** It is asked, whatever it looks like. */ question?: boolean } = {}) {
      if (files.length && !text) {
        const items = files.map((file): WindowItem => ({ id: crypto.randomUUID(), text: file.name, state: 'working', asked: false, files: [file] }));
        update({ items: [...state.items, ...items] });
        return void (async () => { for (const item of items) await saveOnly(item); })();
      }
      const { quote } = state;
      const item: WindowItem = { id: crypto.randomUUID(), text: composeQuestion(text, quote), state: 'working', ...(files.length ? { files, pictures } : { page }), ...(tags.length > 0 && { tags }), ...((quote || tags.length > 0 || question) && { asked: true }) };
      update({ items: [...state.items, item], quote: undefined });
      // A reply is meant for the chat, and words that come with files or a tag are about them, so neither is ever kept as a note instead.
      // Words for one dataset are a request about it, whatever they look like. As a note, a task or a link they would be saved at once and somewhere else.
      void (item.asked || files.length || addingTo() ? ask(item) : save(item));
    },
    /** Files wait in the box until they are sent. A zip is a source of its own: with `hold` it asks first, unless this chat is for adding. */
    async attach(list: File[] | Promise<File[]>, say: (problem: AddProblem) => void, hold?: (sources: Dropped) => void, adding = addingHere()) {
      // One that is open keeps its size, also on Home.
      if (!bubbleOpen()) openBubble();
      const { visit } = state;
      const { files, problems } = await whileReading(WINDOW, async () => {
        const files = await list;
        const single = files.filter((file) => !isZip(file));
        // More than one question takes go in as they do in Explorer.
        if (adding && single.length + bubbleFiles().length > FILE_LIMITS.files) {
          void addMany({ files: single.map((file) => ({ file })), over: 0 }, visit);
          return { files, problems: [] };
        }
        const found = await readFiles(single, bubbleFiles().length);
        addBubbleFiles(found.files);
        return { files, problems: found.problems };
      });
      problems.forEach(say);
      const zips = files.filter(isZip);
      if (!zips.length) return;
      if (hold && !adding) return hold({ paths: [], groups: [{ files: zips.map((file) => ({ file })), over: 0 }] });
      const dataset = addingTo();
      for (const file of zips) {
        const id = crypto.randomUUID();
        if (state.visit === visit) update({ items: [...state.items, { id, text: file.name, state: 'working' }] });
        try {
          const added = await addFile(file);
          patch(id, { state: 'done', saved: { kind: 'zip', source: added.source, name: file.name, dataset } });
        } catch (error) {
          if (state.items.some((item) => item.id === id)) patch(id, { state: 'failed', error: errorMessage(error) });
          else toast.error(errorMessage(error), { description: file.name });
        }
      }
      void changed();
    },
    /** Files wait in the box. Folders and zips become part of the data: at once in a chat that is for adding, otherwise `hold` asks first. */
    async drop(dropped: Promise<Dropped>, connect: (paths: string[]) => void, say: (problem: AddProblem) => void, hold: (sources: Dropped) => void) {
      const adding = addingHere();
      if (!bubbleOpen()) openBubble();
      try {
        const all = await whileReading(WINDOW, () => dropped);
        if (adding) return await this.takeIn(all, connect, say);
        const { files, sources } = splitDropped(all);
        if (sources) hold(sources);
        if (files.length) await this.attach(files, say, hold, false);
      } catch (error) { toast.error(errorMessage(error)); }
    },
    /** Folders are read on their own, and so is a zip whose place Lumen knows. */
    async takeIn({ paths, groups }: Dropped, connect: (paths: string[]) => void, say: (problem: AddProblem) => void) {
      const { visit } = state;
      try {
        if (paths.length) connect(paths);
        for (const group of groups) if (group.name) void addMany(group, visit);
        const single = groups.flatMap(({ name, files }) => name ? [] : files.flatMap(({ file }) => file ? [file] : []));
        if (single.length) await this.attach(single, say);
      } catch (error) { toast.error(errorMessage(error)); }
    },
    /** What was connected stands in the conversation, with how far it is. */
    connected: (sources: readonly { id: string; kind: string; name: string }[]) => showSaved(sources.map(({ id, kind, name }) => ({ kind: kind === 'folder' ? 'folder' : 'zip', source: id, name }))),
    retry(item: WindowItem) {
      // A stored answer to a card has what was chosen on it only in its chat.
      const turn = item.turnId ? stored?.turns.find(({ id }) => id === item.turnId) : undefined;
      void ask(turn?.activity?.answers ? { ...item, text: turn.question, answers: turn.activity.answers } : item);
    },
    /** From a card in the chat. It is meant for the chat, so it is never kept as a note instead. */
    answer(text: string, answers: AskPick[]) {
      const item: WindowItem = { id: crypto.randomUUID(), text, answers, state: 'working', asked: true };
      // What is being written in the box keeps the quote above it.
      update({ items: [...state.items, item] });
      if (state.thread) sentAsk(state.thread, answers);
      void ask(item);
    },
    keep(item: WindowItem) {
      const quotes = item.quotes || Boolean(item.asked && splitQuestion(item.text).quote);
      patch(item.id, { quotes });
      forget(item.id);
      void save({ ...item, quotes }, 'note');
    },
    async change(item: WindowItem, to: SaveKind | 'ask') {
      // Taking back can take a while. The question goes to the chat and the model that were in sight at the press.
      const from = here();
      const before = deletions;
      patch(item.id, { state: 'working' });
      try {
        await takeBack(item);
      } catch (error) {
        return stays(item, error);
      }
      const record = item.saved?.record?.id;
      // Deleted for good on the way: these were its words.
      if (record && erasedRecords.has(record)) return;
      const text = before === deletions ? item.text : ownWords(item);
      if (to === 'ask') await ask({ ...item, text, record, turnId: undefined }, from);
      else await save({ ...item, text, record }, to);
    },
    undo: (item: WindowItem, keep?: Keep) => void takeBack(item, keep).then(
      () => keep ? patch(item.id, { added: undefined, kept: true }) : removeItem(item.id), (error) => stays(item, error)),
    discard(item: WindowItem) { forget(item.id); removeItem(item.id); },
    /** Whether `text` can still go with the question that is being answered, and what puts it there. */
    takes: (text: string, tags?: readonly BoxTag[], to?: Answers) => Boolean(session?.takes(text, tags, to)),
    add(text: string, tags?: readonly BoxTag[]) {
      const id = state.items.find((item) => item.state === 'working' && item.asked)?.id;
      if (!id || !session?.add(text, tags)) return false;
      const { question, tags: all } = session.read().outgoing!;
      patch(id, { text: question, tags: all && [...all] });
      return true;
    },
    stop() { for (const { controller } of startsHere()) controller.abort(); session?.stop(); },
    clear: newWindowChat,
  };
}

const chosenNow = (client: QueryClient) => {
  const values = client.getQueryData(settingsQuery.queryKey)?.values;
  return values && askChoice((key) => values[key]);
};

export type WindowChat = ReturnType<typeof useWindowChat>;
