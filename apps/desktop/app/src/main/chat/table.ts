import { randomUUID } from 'node:crypto';
import { beginAnswer } from '../engine/answers.ts';
import type { Language } from '../../page/dates.ts';
import type { EngineNow, Page } from '../pages/bridge.ts';
import type { OwnTable } from '../pages/own-calls.ts';
import { type Projects, projects } from '../pages/table.ts';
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
import type { KeptText, Unsent } from './kept-text.ts';
import { isAlone, withPlaces } from './places.ts';
import { isTurnedOff, type Preferred, withPreferred } from './preferred.ts';
import { Reader, type Times } from './reader.ts';
import {
  aChat,
  answers,
  changesSwitch,
  chats,
  FROM_PAGE,
  isHere,
  type Label,
  type Model,
  modelList,
  type Models,
  openChat,
  currentQuestion,
  firstQuestion,
  type CurrentQuestion,
  type Question,
  type Search,
  searchIndex,
  serverAddress,
  webSwitch,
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
export type ChatHost = {
  /** Null while Lumen's engine doesn't run. A restart gives another secret. */
  engine(): EngineNow | null;
  canAsk?(): boolean;
  /** Starts it, because somebody opened Chat. */
  start(current?: () => boolean): Promise<boolean>;
  /** Only samples are shown, and nothing of them stays. */
  samples: boolean;
  /** False while the app is locked. */
  isOpen(): boolean;
  /** Whether the app's own files are still what they were. */
  maySend(): boolean | Promise<boolean>;
  /**
   * A question over the window. The first button and Escape are 0. Without a
   * window nobody can answer, so that is 0 as well. The lock closes an open
   * question, and none opens over the lock.
   */
  ask(question: Asked): Promise<number>;
  /** Read for each question, so it is the one of now. */
  readonly language: Language;
  /**
   * The model that the person chose for Chat in Settings, or null for none. An
   * app that has this offers no other one elsewhere by itself.
   */
  preferred?(): Preferred | null;
  /** Text that wasn't sent. */
  kept: KeptText;
  /** For tests: how long silence and a round may take. */
  times?: Times;
};

const KB = 1_024;
const MB = 1_024 * KB;
const CALLS = 16;
/** Answers that are read at once, and rounds of them that wait. */
const READERS = 4;
const ROUNDS = 2;
const KEPT = 8;
/** Each was compared with these requests by hand. So is the next one. */
const VERSIONS = ['0.6.5', '0.7.0'];
/** It has no web search, so it doesn't know the question either. */
const WITHOUT_WEB = '0.6.5';

type Name = keyof typeof FROM_PAGE;
const NAMES = Object.keys(FROM_PAGE) as Name[];
/** Lumen hears nothing of these, so they work without it as well. */
type KeptName = 'unsent' | 'keepUnsent';
const isKept = (name: Name): name is KeptName =>
  name === 'unsent' || name === 'keepUnsent';
/** Everything else that is asked about samples says no. */
const WITH_SAMPLES = new Set<Name>(['chats', 'chat', 'running']);
/** They are asked when somebody opens Chat. Looking for answers starts nothing. */
const OPENS = new Set<Name>(['chats', 'chat', 'models', 'ask']);
/** Whether it was done can only be seen by reading again. */
const UNSURE = new Set<Name>(['newChat', 'ask', 'label', 'deleteChat']);

const of = (chat: string, rest = '') => `/api/chat/${chat}${rest}`;

/** One call of one page. */
type Call = {
  page: Page;
  /** Who was signed in when it came. */
  actor: string | undefined;
  accounts: number;
  engine: EngineNow;
  project: string;
  /** Throws once the page, the engine or the lock isn't what it was. */
  still(): void;
  /** Something may have reached the engine that changes a thing. */
  sent: boolean;
  signal(): AbortSignal;
};

export function createChatTable(host: ChatHost): OwnTable {
  /** The first project that a page found stays its project. */
  const first = new WeakMap<Page, string>();
  /** The same while Lumen is asked for it, so that this is asked only once. */
  const finding = new WeakMap<Page, Promise<string>>();
  /**
   * First contact, even when the call fails. A page opened during a sign-in
   * has no known owner for early typing, so its first answer must differ.
   */
  const since = new WeakMap<Page, number>();
  /** A yes belongs to one sign-in and one model and search destination. */
  const agreed = new Set<string>();
  let readers: Reader[] = [];
  let calls = 0;
  let rounds = 0;
  let asking = false;
  let starting: Promise<boolean> | null = null;

  const engineNow = (): EngineNow => {
    if (!host.isOpen()) throw new Failed('locked');
    const engine = host.engine();
    if (!engine) throw new Failed('offline');
    if (!VERSIONS.includes(engine.version)) throw new Failed('other_version');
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

  const get = async (call: Call, path: string, takes: number) => {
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
  const change = async (call: Call, request: Request, sends = 2 * KB) => {
    if (!(await host.maySend())) throw new Failed('unprotected');
    call.still();
    call.sent = true;
    return send(
      call.engine,
      request,
      call.project,
      { sends, takes: MB },
      call.signal()
    );
  };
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

  const projectOf = async (page: Page, engine: EngineNow) => {
    const old = first.get(page);
    if (old) return old;
    const now =
      finding.get(page) ??
      findProject(page, engine).finally(() => finding.delete(page));
    finding.set(page, now);
    return now;
  };
  const findProject = async (page: Page, engine: EngineNow) => {
    const answer = await send(
      engine,
      { method: 'GET', path: '/api/workspaces' },
      null,
      { sends: KB, takes: 512 * KB },
      AbortSignal.timeout(LIMIT_MS)
    );
    const list: Projects = shaped(() => projects(answer));
    const wanted = list.opens ?? list.root;
    const isThere = list.workspaces.some((library) =>
      library.projects.some(({ id }) => id === wanted)
    );
    if (!isThere) throw new Failed('workspace_deleted');
    const now = engineNow();
    if (now.origin !== engine.origin || now.secret !== engine.secret)
      throw new Failed('offline');
    first.set(page, wanted);
    return wanted;
  };

  const readChat = async (call: Call, chat: string) => {
    const answer = await get(call, of(chat), 32 * MB);
    return shaped(() => openChat(answer));
  };
  const addressOf = async (call: Call, server: string) => {
    const path = `/api/local-providers/${encodeURIComponent(server)}`;
    const answer = await get(call, path, MB);
    return shaped(() => serverAddress(answer)).baseURL;
  };
  const worksAlone = (call: Call) =>
    isAlone((path) => get(call, path, MB), call.still);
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
  /**
   * Who looks for records that fit a question. Not known counts as unsure.
   * The address is for the question over the window, never for the page.
   */
  const readSearch = async (call: Call): Promise<Searched> => {
    try {
      const answer = await get(call, '/api/embeddings/status', 64 * KB);
      const { provider } = searchIndex(answer);
      if (provider === 'off' || provider === 'builtin')
        return { place: 'device' };
      if (provider === 'google') return { place: 'cloud', who: 'Google' };
      if (provider !== 'ollama' && provider !== 'lmstudio')
        return { place: 'unknown' };
      const address = await addressOf(call, provider);
      if (!isHere(address)) return { place: 'network', address };
      const isSure = provider === 'ollama' || (await worksAlone(call));
      return { place: isSure ? 'device' : 'unsure' };
    } catch {
      call.still();
      return { place: 'unknown' };
    }
  };

  /**
   * With the web on, words of a question can go to a search on the internet.
   * Chat doesn't say so and shows no searches yet, so it doesn't ask at all.
   */
  const checkWeb = async (call: Call, { place }: Model) => {
    if (place !== 'cloud' || call.engine.version === WITHOUT_WEB) return;
    const answer = await get(call, '/api/web', 8 * KB);
    if (shaped(() => webSwitch(answer)).on) throw new Failed('web_on');
  };

  /**
   * After an answer Lumen can ask the same model again, to look for changes to
   * records. Chat shows none of them, so the person hears of it before.
   */
  const looksForChanges = async (call: Call, { place }: Model) => {
    if (place === 'device') return false;
    const answer = await get(call, '/api/chat-changes/settings', KB);
    return shaped(() => changesSwitch(answer)).on;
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
    await checkWeb(call, model);
    const again = await looksForChanges(call, model);
    const address =
      model.place === 'network' ? await addressOf(call, model.provider) : null;
    return { chat, model, address, again, search };
  };
  type Now = {
    model: Model;
    address: string | null;
    again: boolean;
    search: Searched;
  };
  const searchOf = ({ search }: Now) =>
    JSON.stringify([search.place, search.who, search.address]);
  /** A yes counts for exactly what the question over the window said. */
  const yesFor = ({ actor, accounts, project }: Call, now: Now) =>
    JSON.stringify([
      actor,
      accounts,
      project,
      now.model.provider,
      now.model.model,
      now.model.place,
      now.address,
      now.again,
      searchOf(now),
    ]);

  const read = (
    reader: Reader,
    body: ReadableStream<Uint8Array> | null,
    finished?: () => void
  ) => {
    readers.push(reader);
    const over = readers.filter(({ isOpen }) => !isOpen).slice(0, -KEPT);
    readers = readers.filter((one) => !over.includes(one));
    void reader.read(body, finished);
  };
  const hasRoom = () => {
    if (readers.filter(({ isOpen }) => isOpen).length >= READERS)
      throw new Failed('busy');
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
  const mine = (page: Page, run: string, chat?: string) => {
    const found = readers.find(
      (one) =>
        one.page === page && one.run === run && (!chat || one.chat === chat)
    );
    if (!found) throw new Failed('not_found');
    return found;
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
    const { models } = await readModels(call);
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
      provider: selected.provider,
      model: selected.model,
      place: selected.place,
      search: search.place,
    };
    const stillChosen = () => {
      if (!followsDefault) return;
      const now = host.preferred?.();
      if (now?.provider !== saved?.provider || now?.model !== saved?.model)
        throw new Failed('place_changed');
    };
    stillChosen();
    return ask(call, asked, stillChosen);
  };

  const ask = async (call: Call, asked: Question, stillChosen?: () => void) => {
    if (!call.actor) throw new Failed('cancelled');
    hasRoom();
    let now = await checkQuestion(call, asked);
    if (now.model.place !== 'device' || now.search.place !== 'device') {
      const yes = yesFor(call, now);
      if (!agreed.has(yes)) {
        const search = searchOf(now);
        await confirm(call, maySend(host.language, now));
        // Somebody may have changed something while the question was open.
        now = await checkQuestion(call, asked);
        if (searchOf(now) !== search) throw new Failed('search_changed');
        if (yesFor(call, now) !== yes) throw new Failed('place_changed');
        // Nobody knows whether it is the same search the next time.
        if (now.search.place !== 'unknown') agreed.add(yes);
      }
    }
    if (!(await host.maySend())) throw new Failed('unprotected');
    call.still();
    hasRoom();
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
    read(reader, response.body, answer?.finished);
    return { run: reader.run };
  };

  const join = async (
    call: Call,
    { chat, run }: { chat: string; run: string }
  ) => {
    const isRead = readers.some(
      (one) => one.page === call.page && one.run === run && one.isOpen
    );
    if (isRead) return { run };
    hasRoom();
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
    readers = readers.filter(
      (one) => one.page !== call.page || one.run !== run
    );
    read(reader, body);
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
      case 'running': {
        FROM_PAGE.running(given);
        const answer = await get(call, '/api/answers', 4 * MB);
        return shaped(() => answers(answer));
      }
      case 'next': {
        const { run: id, after } = FROM_PAGE.next(given);
        const reader = mine(call.page, id);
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
          const { question, locale, picked } = firstQuestion(given);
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
        mine(call.page, id, chat);
        // Without the number the engine would stop whatever runs there.
        const path = of(chat, '/stop');
        await change(call, { method: 'POST', path, body: { run: id } });
        return null;
      }
      case 'seenAnswer': {
        const { chat } = FROM_PAGE.seenAnswer(given);
        const path = of(chat, '/seen');
        await change(call, { method: 'POST', path, body: {} });
        readers = readers.filter((one) => one.chat !== chat || one.isOpen);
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
        await change(call, { method: 'DELETE', path: of(chat) });
        await host.kept.forgetChat(call.project, chat);
        for (const one of readers) if (one.chat === chat) one.leave();
        readers = readers.filter((one) => one.chat !== chat);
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

  /** A page that is gone reads nothing more. The answer itself goes on. */
  const sweep = () => {
    for (const one of readers) if (!one.page.isCurrent()) one.leave();
    readers = readers.filter(({ page }) => page.isCurrent());
  };

  const nameOf = (name: string) =>
    NAMES.find((known) => name === `chat.${known}`);

  return {
    names: NAMES.map((name) => `chat.${name}`),
    afterClick: ['chat.ask', 'chat.deleteChat', 'chat.models'],
    asks: ['chat.ask', 'chat.deleteChat'],
    async run(given, value, isCurrent, page) {
      const name = nameOf(given);
      const no = (code: string) => ({ ok: true, value: { code } }) as const;
      if (!name) return no('invalid_request');
      const route = name === 'ask' ? page.route : undefined;
      const actor = host.kept.actor();
      const accounts = host.kept.accounts;
      if (!since.has(page))
        since.set(page, actor === undefined ? -1 : accounts);
      sweep();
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
          if (route?.aborted || !isCurrent()) throw new Failed('cancelled');
          if (actor !== host.kept.actor() || accounts !== host.kept.accounts)
            throw new Failed('cancelled');
          const now = engineNow();
          if (now.origin !== engine.origin || now.secret !== engine.secret)
            throw new Failed('offline');
        };
        const project = await projectOf(page, engine);
        const signal = () => AbortSignal.timeout(LIMIT_MS);
        call = {
          page,
          actor,
          accounts,
          engine,
          project,
          still,
          sent: false,
          signal,
        };
        still();
        const answer = await run(call, name, value);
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
