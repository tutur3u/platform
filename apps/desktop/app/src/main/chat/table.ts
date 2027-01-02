import { randomUUID } from 'node:crypto';
import { beginAnswer } from '../engine/answers.ts';
import { compatible } from '../engine/contract.ts';
import { lockTurn } from '../lock/state.ts';
import type { EngineNow, Page } from '../pages/bridge.ts';
import type { OwnTable } from '../pages/own-calls.ts';
import { skillState } from '../skills/table.ts';
import {
  codeFor,
  Declined,
  Failed,
  LIMIT_MS,
  open,
  type Request,
  send,
  shaped,
} from './engine.ts';
import { askVal, VAL } from './ask-val.ts';
import { type AskedFiles, againFiles, askedFiles, checkTold } from './files.ts';
import type { Call, Change, Get } from './call.ts';
import type { ChatHost } from './host.ts';
import { readModelsHere } from './models-here.ts';
import { createProjects } from './project.ts';
import { checkWeb, looksForChanges } from './more-requests.ts';
import { addressOf, searchPlace } from './search-place.ts';
import { createFileCalls } from './send-files.ts';
import { readsOf } from '../../shared/chat-files.ts';
import type { Unsent } from './kept-text.ts';
import { isAlone, withPlaces } from './places.ts';
import { isTurnedOff, withPreferred } from './preferred.ts';
import { Reader } from './reader.ts';
import { createReaders } from './readers.ts';
import { searchOf, yesFor } from './yes.ts';
import { createValRuns } from './val-runs.ts';
import {
  aChat,
  answers,
  chats,
  FROM_PAGE,
  type Label,
  type Model,
  modelList,
  needsModel,
  type Models,
  openChat,
  QUESTION,
  currentQuestion,
  firstQuestion,
  type CurrentQuestion,
  type Question,
  type Search,
} from './values.ts';
import {
  mayDelete,
  maySend,
  type Question as Asked,
  type Searched,
  YES,
} from './words.ts';

/**
 * Everything that the Chat page may ask. A page sends a name and values. The
 * path, the method and the headers are made here, and only the fields named in
 * `values.ts` come back. A new name needs a security review.
 */
export type { ChatHost } from './host.ts';

const KB = 1_024;
const MB = 1_024 * KB;
const CALLS = 16;
/** Rounds of answers that wait at once. */
const ROUNDS = 2;

type Name = keyof typeof FROM_PAGE;
const NAMES = Object.keys(FROM_PAGE) as Name[];
/** Lumen hears nothing of these, so they work without it as well. */
type KeptName = 'unsent' | 'keepUnsent';
const isKept = (name: Name): name is KeptName =>
  name === 'unsent' || name === 'keepUnsent';
/** Everything else that is asked about samples says no. */
const WITH_SAMPLES = new Set<Name>(['chats', 'chat', 'running']);
/** They are asked when somebody opens Chat. Looking for answers starts nothing. */
const OPENS = new Set<Name>([
  'chats',
  'chat',
  'models',
  'modelsHere',
  'filesGo',
  'ask',
]);
/** Whether it was done can only be seen by reading again. */
const UNSURE = new Set<Name>(['newChat', 'ask', 'label', 'deleteChat']);

const of = (chat: string, rest = '') => `/api/chat/${chat}${rest}`;

export function createChatTable(host: ChatHost): OwnTable {
  /**
   * First contact, even when the call fails. A page opened during a sign-in
   * has no known owner for early typing, so its first answer must differ.
   */
  const since = new WeakMap<Page, number>();
  /** A yes belongs to one sign-in and one model and search destination. */
  const agreed = new Set<string>();
  let calls = 0;
  let rounds = 0;
  let asking = false;
  let starting: Promise<boolean> | null = null;
  const val = createValRuns(host.times?.keep);
  const readers = createReaders(val, host.times);

  const engineNow = (): EngineNow => {
    if (!host.isOpen()) throw new Failed('locked');
    const engine = host.engine();
    if (!engine) throw new Failed('offline');
    if (!compatible(engine.contract)) throw new Failed('other_version');
    return engine;
  };
  const callers = new Set<() => boolean>();
  const start = async (current: () => boolean) => {
    if (!host.isOpen() || host.engine()) return;
    callers.add(current);
    starting ??= host
      .start(() => [...callers].some((live) => live()))
      .finally(() => {
        callers.clear();
        starting = null;
      });
    await starting.catch(() => false);
  };

  const get: Get = async (call, path, takes) => {
    const answer = await send(
      call.engine,
      { method: 'GET', path },
      call.project,
      { sends: 8 * KB, takes },
      call.signal()
    );
    call.still();
    return answer;
  };
  const change: Change = async (
    call,
    request,
    sends = 2 * KB,
    signal = call.signal()
  ) => {
    if (!(await host.maySend())) throw new Failed('unprotected');
    call.still();
    call.sent = true;
    return send(
      call.engine,
      request,
      call.project,
      { sends, takes: MB },
      signal
    );
  };
  const { first, projectOf } = createProjects(engineNow);
  /** One question at a time. False for no, Escape and a closed window. */
  const confirm = async (call: Call, question: Asked) => {
    if (asking) throw new Failed('busy');
    asking = true;
    try {
      if ((await host.ask(question)) !== YES) throw new Failed('cancelled');
    } finally {
      asking = false;
    }
    call.still();
  };

  const readChat = async (call: Call, chat: string) => {
    const answer = await get(call, of(chat), 32 * MB);
    return shaped(() => openChat(answer));
  };
  const worksAlone = (call: Call) =>
    isAlone((path) => get(call, path, MB), call.still);
  const readSearch = (call: Call) =>
    searchPlace(call, get, () => worksAlone(call));
  const { readAgain, readGoes, readNear, readTakes, saveFiles } =
    createFileCalls(get, change, worksAlone, readSearch);
  const readModels = async (call: Call): Promise<Models> => {
    if (host.preferred && (await isTurnedOff((path) => get(call, path, MB))))
      return { models: [], more: [], usual: null };
    const answer = await get(call, '/api/models/choices', MB);
    const list = await withPlaces(
      shaped(() => modelList(answer)),
      () => worksAlone(call)
    );
    if (!host.preferred) return list;
    return withPreferred(list, host.preferred());
  };
  /** What the page was shown has to be so now, or nothing is sent. */
  const checkQuestion = async (call: Call, asked: Question) => {
    const [chat, { models }, search] = await Promise.all([
      readChat(call, asked.chat),
      readModels(call),
      readSearch(call),
    ]);
    if (chat.page.seen !== asked.seen) throw new Failed('stale');
    const model = models.find(
      ({ provider, model: name }) =>
        provider === asked.provider && name === asked.model
    );
    if (model?.place !== asked.place) throw new Failed('place_changed');
    if (search.place !== asked.search) throw new Failed('search_changed');
    await checkWeb(call, get, model);
    const again = await looksForChanges(call, get, model);
    const address =
      model.place === 'network'
        ? await addressOf(call, get, model.provider)
        : null;
    const files =
      asked.files &&
      (await readGoes(
        call,
        asked.files.list.map(({ as }) => as),
        model
      ));
    if (files && asked.files) checkTold(files, asked.files);
    const before = chat.page.turns.find(({ id }) => id === asked.replace);
    const kept = await readAgain(call, before, model);
    const goes = files ?? kept?.goes;
    const near = await readNear(call, goes);
    return { chat, model, address, again, search, files: goes, near, kept };
  };

  /** Opens a stream. The limit of time is only for its beginning. */
  const stream = async (call: Call, reader: Reader, request: Request) => {
    const late = new AbortController();
    const timer = setTimeout(
      () => late.abort(new DOMException('', 'TimeoutError')),
      LIMIT_MS
    );
    try {
      return await open(
        call.engine,
        request,
        call.project,
        16 * KB,
        AbortSignal.any([reader.left.signal, late.signal])
      );
    } finally {
      clearTimeout(timer);
    }
  };
  // The first Send is a single trusted gesture. Resolve the destination here,
  // then use the same checks and consent dialog as any other question.
  const resolveQuestion = async (call: Call, input: CurrentQuestion) => {
    const chat = await readChat(call, input.chat);
    if (chat.page.seen !== input.seen) throw new Failed('stale');
    const thread: Record<string, unknown> = chat.page.thread;
    const { provider, model } = thread;
    const previous =
      typeof provider === 'string' && typeof model === 'string'
        ? { provider, model }
        : null;
    const followsDefault = !input.picked && !previous;
    const saved = host.preferred?.();
    const target = input.picked ?? previous ?? saved;
    const stillChosen = () => {
      if (!followsDefault) return;
      const now = host.preferred?.();
      if (now?.provider !== saved?.provider || now?.model !== saved?.model)
        throw new Failed('place_changed');
    };
    if (host.val && target?.provider === VAL) {
      // The page names Val itself, so it has shown where the question goes.
      if (followsDefault) throw new Failed('place_changed');
      return askVal(
        {
          ...{ val: host.val, runs: val, host, get, change, engineNow },
          ...{ readers, confirm, readChat },
        },
        call,
        input,
        chat,
        target.model,
        stillChosen
      );
    }
    if (input.question.length > QUESTION) throw new Failed('too_long');
    const list = await readModels(call);
    if (needsModel(list)) throw new Failed('no_model');
    const { models } = list;
    const selected = target
      ? models.find(
          (m) => m.provider === target.provider && m.model === target.model
        )
      : (models.find((m) => m.place === 'device' && m.first) ??
        models.find((m) => m.place === 'device'));
    if (!selected || (input.picked && selected.place !== input.picked.place))
      throw new Failed('place_changed');
    const search = await readSearch(call);
    const asked: Question = {
      chat: input.chat,
      question: input.question,
      seen: input.seen,
      locale: input.locale,
      replace: input.replace,
      files: input.files,
      provider: selected.provider,
      model: selected.model,
      place: selected.place,
      search: search.place,
    };
    stillChosen();
    return ask(call, asked, stillChosen);
  };

  const ask = async (call: Call, asked: Question, stillChosen?: () => void) => {
    if (!call.actor) throw new Failed('cancelled');
    readers.hasRoom(call, asked.chat);
    let now = await checkQuestion(call, asked);
    if (
      now.model.place !== 'device' ||
      now.search.place !== 'device' ||
      now.files?.receivers.length
    ) {
      const yes = yesFor(call, now);
      if (call.isReported || !agreed.has(yes)) {
        const search = searchOf(now);
        await confirm(call, maySend(host.language, now));
        // Somebody may have changed something while the question was open.
        now = await checkQuestion(call, asked);
        if (searchOf(now) !== search) throw new Failed('search_changed');
        if (yesFor(call, now) !== yes) throw new Failed('place_changed');
        // Nobody knows whether it is the same search the next time.
        if (now.search.place !== 'unknown') {
          agreed.add(yes);
          // Who may have the files may have a question without any.
          if (now.model.place !== 'device' || now.search.place !== 'device')
            agreed.add(yesFor(call, { ...now, files: undefined }));
        }
      }
    }
    if (!(await host.maySend())) throw new Failed('unprotected');
    call.still();
    readers.hasRoom(call, asked.chat);
    let along: AskedFiles | undefined =
      now.kept && againFiles(now.kept.ids, now.kept.goes);
    if (asked.files) {
      const { saved, goes } = await saveFiles(
        call,
        asked.files,
        now.model,
        asked.locale
      );
      // Reading a file can show that there is nothing in it, or take so long that something else changed.
      if (asked.files.reads.some((_, at) => readsOf(goes, at) === 'not'))
        throw new Failed('file_unread');
      checkTold(goes, asked.files);
      const before = yesFor(call, now);
      now = await checkQuestion(call, asked);
      if (yesFor(call, now) !== before) throw new Failed('place_changed');
      along = askedFiles(saved, goes);
      if (!(await host.maySend())) throw new Failed('unprotected');
      call.still();
      readers.hasRoom(call, asked.chat);
    }
    const { chat, page } = { chat: asked.chat, page: call.page };
    const reader = new Reader({ chat, run: randomUUID(), page }, host.times);
    if (host.canAsk && !host.canAsk()) throw new Failed('cancelled');
    stillChosen?.();
    call.sent = true;
    const answer = beginAnswer(call.engine, call.project);
    const response = await stream(call, reader, {
      method: 'POST',
      path: of(chat, '/send'),
      body: {
        question: asked.question,
        provider: asked.provider,
        model: asked.model,
        locale: asked.locale,
        ...(asked.replace !== undefined && { replace: asked.replace }),
        ...along,
        observed: now.chat.observed,
        run: reader.run,
      },
    }).catch((error: unknown) => {
      answer?.failed(error instanceof Declined);
      throw error;
    });
    answer?.accepted();
    if (asked.replace === undefined)
      host.kept.taken(
        call.actor,
        { project: call.project, chat },
        asked.question,
        now.chat.page.turns.length === 0
      );
    readers.read(reader, response.body, answer?.finished);
    return { run: reader.run };
  };

  const join = async (
    call: Call,
    { chat, run }: { chat: string; run: string }
  ) => {
    if (readers.isRead(call.page, run)) return { run };
    if (val.has(call.project, chat, run))
      return readers.followVal(call, chat, run);
    readers.hasRoom(call, chat);
    const list = await get(call, '/api/answers', 4 * MB);
    const isThere = shaped(() => answers(list)).some(
      (one) => one.chat === chat && one.run === run
    );
    if (!isThere) throw new Failed('not_found');
    const reader = new Reader({ chat, run, page: call.page }, host.times);
    const request = {
      method: 'GET',
      path: of(chat, `/answer?run=${run}`),
    } as const;
    const { body } = await stream(call, reader, request);
    readers.read(reader, body);
    return { run };
  };

  const run = async (
    call: Call,
    name: Exclude<Name, KeptName>,
    given: unknown
  ): Promise<unknown> => {
    switch (name) {
      case 'chats': {
        const { q } = FROM_PAGE.chats(given);
        const path = `/api/chat${q ? `?q=${encodeURIComponent(q)}` : ''}`;
        const answer = await get(call, path, MB);
        return shaped(() => chats(answer));
      }
      case 'chat':
        return (await readChat(call, FROM_PAGE.chat(given).chat)).page;
      case 'models': {
        FROM_PAGE.models(given);
        const [list, { place, who }] = await Promise.all([
          readModels(call),
          readSearch(call),
        ]);
        const search: Search = who ? { place, who } : { place };
        return { ...list, search };
      }
      case 'modelsHere':
        FROM_PAGE.modelsHere(given);
        if (
          host.preferred &&
          (await isTurnedOff((path) => get(call, path, MB)))
        )
          return [];
        return readModelsHere(call, get, () => worksAlone(call));
      case 'warm': {
        const body = FROM_PAGE.warm(given);
        if (
          host.preferred &&
          (await isTurnedOff((path) => get(call, path, MB)))
        )
          return null;
        // No word of the person goes along, and the engine loads only what runs on this Mac.
        await change(call, { method: 'POST', path: '/api/chat/warm', body });
        return null;
      }
      case 'filesGo': {
        const { files, provider, model } = FROM_PAGE.filesGo(given);
        const { originals: _, ...goes } = await readGoes(call, files, {
          provider,
          model,
        });
        return goes;
      }
      case 'takes':
        return readTakes(call, FROM_PAGE.takes(given).models);
      case 'skills': {
        const answer = await get(call, '/api/studio', 2 * MB);
        call.still();
        return shaped(() => skillState(answer)).off;
      }
      case 'running': {
        FROM_PAGE.running(given);
        const answer = await get(call, '/api/answers', 4 * MB);
        return [...shaped(() => answers(answer)), ...val.list(call.project)];
      }
      case 'next': {
        const { run: id, after } = FROM_PAGE.next(given);
        const reader = readers.mine(call.page, id);
        if (rounds >= ROUNDS && !reader.isWaitedFor) throw new Failed('busy');
        rounds += 1;
        try {
          return await reader.next(after);
        } finally {
          rounds -= 1;
        }
      }
      case 'newChat': {
        FROM_PAGE.newChat(given);
        const request = {
          method: 'POST',
          path: '/api/chat',
          body: {},
        } as const;
        const answer = await change(call, request);
        return shaped(() => aChat(answer));
      }
      case 'ask':
        // Consume the click before creation, even if a cold start takes seconds.
        if (given && typeof given === 'object' && 'first' in given) {
          const { question, locale, picked, files } = firstQuestion(given);
          if (!call.actor) throw new Failed('cancelled');
          const answer = await change(call, {
            method: 'POST',
            path: '/api/chat',
            body: {},
          });
          const { id } = shaped(() => aChat(answer));
          call.sent = false;
          call.still();
          const { page } = await readChat(call, id);
          if (page.thread.id !== id || page.turns.length)
            throw new Failed('stale');
          const base = { chat: id, seen: page.seen };
          try {
            const result = await resolveQuestion(call, {
              ...base,
              question,
              locale,
              picked,
              files,
              resolve: true,
            });
            return { ...base, ...result };
          } catch (error) {
            const code =
              call.sent && !(error instanceof Declined)
                ? 'unknown'
                : codeFor(error);
            return { ...base, code };
          }
        }
        if (given && typeof given === 'object' && 'resolve' in given)
          return resolveQuestion(call, currentQuestion(given));
        return ask(call, FROM_PAGE.ask(given));
      case 'join':
        return join(call, FROM_PAGE.join(given));
      case 'stop': {
        const { chat, run: id } = FROM_PAGE.stop(given);
        readers.mine(call.page, id, chat);
        if (val.has(call.project, chat, id)) {
          val.stop(call.project, chat, id);
          return null;
        }
        // Without the number the engine would stop whatever runs there.
        const path = of(chat, '/stop');
        await change(call, { method: 'POST', path, body: { run: id } });
        return null;
      }
      case 'seenAnswer': {
        const { chat } = FROM_PAGE.seenAnswer(given);
        val.seen(call.project, chat);
        const path = of(chat, '/seen');
        await change(call, { method: 'POST', path, body: {} });
        readers.seen(chat);
        return null;
      }
      case 'label': {
        const { chat, ...body }: Label = FROM_PAGE.label(given);
        const answer = await change(call, {
          method: 'PATCH',
          path: of(chat),
          body,
        });
        return shaped(() => aChat(answer));
      }
      case 'deleteChat': {
        const { chat } = FROM_PAGE.deleteChat(given);
        const { title } = await readChat(call, chat);
        await confirm(call, mayDelete(host.language, title));
        val.drop(call.project, chat);
        await change(call, { method: 'DELETE', path: of(chat) });
        await host.kept.forgetChat(call.project, chat);
        readers.deleted(chat);
        return null;
      }
    }
  };

  /** One chat of the page's own project. The project is asked for only once. */
  const runKept = async (
    name: KeptName,
    given: unknown,
    page: Page,
    isCurrent: () => boolean
  ): Promise<(Unsent & { since: number }) | boolean> => {
    if (host.samples) throw new Failed('not_with_samples');
    const kept = name === 'keepUnsent' ? FROM_PAGE.keepUnsent(given) : null;
    const { chat } = kept ?? FROM_PAGE.unsent(given);
    let project = first.get(page);
    if (!project) {
      await start(isCurrent);
      project = await projectOf(page, engineNow());
    }
    // A page that is gone must not take the place of a newer text.
    if (!isCurrent()) throw new Failed('cancelled');
    if (!kept) {
      const answer = await host.kept.read(project, chat);
      if (
        answer.whose !== host.kept.actor() ||
        answer.accounts !== host.kept.accounts ||
        !isCurrent()
      )
        throw new Failed('cancelled');
      return { ...answer, since: since.get(page) ?? -1 };
    }
    return host.kept.keep(kept.whose, project, chat, kept.text);
  };

  const nameOf = (name: string) =>
    NAMES.find((known) => name === `chat.${known}`);

  return {
    names: NAMES.map((name) => `chat.${name}`),
    afterClick: ['chat.ask', 'chat.deleteChat', 'chat.skills', 'chat.models'],
    asks: ['chat.ask', 'chat.deleteChat'],
    async run(given, value, isCurrent, page, isReported = false) {
      const name = nameOf(given);
      const lock = lockTurn();
      const no = (code: string) => ({ ok: true, value: { code } }) as const;
      if (!name) return no('invalid_request');
      const route = name === 'ask' ? page.route : undefined;
      const actor = host.kept.actor();
      const accounts = host.kept.accounts;
      if (!since.has(page))
        since.set(page, actor === undefined ? -1 : accounts);
      readers.sweep();
      // A round that waits holds no other call up. It has a limit of its own.
      // A warm draft touches no engine and can still be saved on close.
      const counted = name !== 'next' && !(isKept(name) && first.has(page));
      if (counted && calls >= CALLS) return no('busy');
      let call: Call | null = null;
      if (counted) calls += 1;
      try {
        if (name === 'preferred') {
          FROM_PAGE.preferred(value);
          if (!isCurrent()) throw new Failed('cancelled');
          return { ok: true, value: { value: host.preferred?.() ?? null } };
        }
        if (isKept(name)) {
          const answer = await runKept(name, value, page, isCurrent);
          return { ok: true, value: { value: answer } };
        }
        if (OPENS.has(name) || starting)
          await start(
            () =>
              !route?.aborted &&
              isCurrent() &&
              actor === host.kept.actor() &&
              accounts === host.kept.accounts
          );
        const engine = engineNow();
        if (host.samples && !WITH_SAMPLES.has(name))
          throw new Failed('not_with_samples');
        const still = () => {
          if (
            (name === 'skills' || name === 'ask') &&
            (lock !== lockTurn() || page.route?.aborted)
          )
            throw new Failed('cancelled');
          if (route?.aborted || !isCurrent()) throw new Failed('cancelled');
          if (actor !== host.kept.actor() || accounts !== host.kept.accounts)
            throw new Failed('cancelled');
          const now = engineNow();
          if (now !== engine) throw new Failed('offline');
        };
        if (name === 'skills') {
          still();
          FROM_PAGE.skills(value);
          if (!actor) throw new Failed('cancelled');
        }
        const project = await projectOf(page, engine);
        const signal = () => AbortSignal.timeout(LIMIT_MS);
        call = {
          ...{ page, actor, accounts, engine },
          ...{ project, still, sent: false, isReported, signal },
        };
        still();
        const answer = await run(call, name, value);
        if (name === 'skills') still();
        return { ok: true, value: { value: answer ?? null } };
      } catch (error) {
        const isUnsure =
          call?.sent && UNSURE.has(name) && !(error instanceof Declined);
        return no(isUnsure ? 'unknown' : codeFor(error));
      } finally {
        if (counted) calls -= 1;
      }
    },
  };
}
