import { activityOf } from '../../shared/lumen-activity.ts';
import { createHash } from 'node:crypto';
import {
  type Check,
  exactly,
  list,
  maybe,
  oneOf,
  only,
  orNull,
  Refused,
  whole,
  words,
  yesNo,
} from '../pages/check.ts';
import {
  filesGoFrom,
  filesOf,
  type SentFiles,
  sentFiles,
  takesFrom,
} from './files.ts';
import { messageLimit } from '../../shared/val/conversation.ts';
import { UNSENT } from './kept-text.ts';

/** What Chat takes from a page and from the engine, and nothing else. */

/** The engine takes no more in one question, and RMIT Val takes more. */
export const QUESTION = 2_000;
export const MOST_CHANGES = 1_000_000;

const uuid = words(36, /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/);
const provider = words(40, /^[a-z0-9-]+$/);
const model = words(200, /^\P{Cc}+$/u);
const when = whole();
/** What the engine says, by the address of a model alone. */
const place = oneOf('device', 'network', 'cloud');
/** `unsure`: the program on this Mac may let another computer do the work. */
const shown = oneOf('device', 'unsure', 'network', 'cloud');
const search = oneOf('device', 'unsure', 'network', 'cloud', 'unknown');
export type Place = 'device' | 'unsure' | 'network' | 'cloud';

/** A longer text is cut. One long title must not hide all the others. */
const cut =
  (most: number): Check<string> =>
  (value) =>
    words(1_000_000)(value).slice(0, most);

const filled =
  (most: number): Check<string> =>
  (value) => {
    const text = words(most)(value);
    if (!text.trim()) throw new Refused();
    return text;
  };

const nothing = exactly({});
const ofRun = exactly({ chat: uuid, run: uuid });
const ofChat = exactly({ chat: uuid });

export type Question = {
  chat: string;
  question: string;
  provider: string;
  model: string;
  place: Place;
  search: Search['place'];
  locale: 'en' | 'vi';
  seen: string;
  replace?: string;
  files?: SentFiles;
};
export type CurrentQuestion = Omit<
  Question,
  'provider' | 'model' | 'place' | 'search'
> & {
  resolve: true;
  picked: Chosen | null;
};
export const firstQuestion = exactly({
  first: (value: unknown) => {
    if (value !== true) throw new Refused();
    return true;
  },
  question: filled(messageLimit),
  locale: oneOf('en', 'vi'),
  picked: orNull(exactly({ provider, model, place: shown })),
  files: maybe(sentFiles),
}) as Check<Pick<CurrentQuestion, 'question' | 'locale' | 'picked' | 'files'>>;

export const currentQuestion = exactly({
  chat: uuid,
  question: filled(messageLimit),
  locale: oneOf('en', 'vi'),
  seen: words(64, /^[0-9a-f]{64}$/),
  replace: maybe(uuid),
  resolve: (value: unknown) => {
    if (value !== true) throw new Refused();
    return true;
  },
  picked: orNull(exactly({ provider, model, place: shown })),
  files: maybe(sentFiles),
}) as Check<CurrentQuestion>;

export type Label = {
  chat: string;
  title?: string;
  pinned?: boolean;
  archived?: boolean;
};
const label = exactly({
  chat: uuid,
  title: maybe(filled(120)),
  pinned: maybe(yesNo),
  archived: maybe(yesNo),
});

/** A field that is not named here is refused, not left out. */
export const FROM_PAGE = {
  chats: exactly({ q: maybe(words(120)) }) as Check<{ q?: string }>,
  chat: ofChat as Check<{ chat: string }>,
  models: nothing,
  modelsHere: nothing,
  warm: exactly({ provider, model }) as Check<{
    provider: string;
    model: string;
  }>,
  filesGo: filesGoFrom,
  takes: takesFrom,
  skills: nothing,
  preferred: nothing,
  running: nothing,
  next: exactly({ run: uuid, after: whole(0, MOST_CHANGES) }) as Check<{
    run: string;
    after: number;
  }>,
  newChat: nothing,
  ask: exactly({
    chat: uuid,
    question: filled(QUESTION),
    provider,
    model,
    place: shown,
    search,
    locale: oneOf('en', 'vi'),
    seen: words(64, /^[0-9a-f]{64}$/),
    replace: maybe(uuid),
    files: maybe(sentFiles),
  }) as Check<Question>,
  join: ofRun as Check<{ chat: string; run: string }>,
  stop: ofRun as Check<{ chat: string; run: string }>,
  seenAnswer: ofChat as Check<{ chat: string }>,
  label: ((value) => {
    const given = label(value);
    if (Object.keys(given).length !== 2) throw new Refused();
    return given;
  }) as Check<Label>,
  deleteChat: ofChat as Check<{ chat: string }>,
  unsent: exactly({ chat: orNull(uuid) }) as Check<{ chat: string | null }>,
  keepUnsent: exactly({
    chat: orNull(uuid),
    text: words(UNSENT),
    whose: uuid,
  }) as Check<{ chat: string | null; text: string; whose: string }>,
};

const chat = {
  id: uuid,
  title: cut(400),
  pinned: yesNo,
  archived: maybe(yesNo),
  provider: orNull(cut(120)),
  model: orNull(cut(200)),
  createdAt: when,
  updatedAt: when,
};
export type Chat = { id: string; title: string };
export const aChat = only(chat) as Check<Chat>;
export const chats = list(aChat, 1_000);

const reads: Check = (value) => {
  const { kind, ids } = only({
    kind: oneOf('all', 'collections', 'records'),
    ids: maybe(list(words(200), 100_000)),
  })(value) as { kind: string; ids?: string[] };
  return { kind, count: ids?.length ?? 0 };
};
/** What stands in an answer for a page of the web, as the page may show it. */
export type WebPage = {
  number: number;
  title: string;
  site: string;
  /** Missing when it can't be opened: only https, and without a name or a password in it. */
  address?: string;
};
const aPage = only({
  number: whole(1, 9_999),
  title: cut(1_000),
  address: words(2_048),
}) as Check<{ number: number; title: string; address: string }>;
const webPage = (value: unknown): WebPage => {
  const { number, title, address } = aPage(value);
  const { protocol, hostname, username, password, href } = new URL(address);
  const site = hostname.replace(/^www\./, '');
  if (!/^https?:$/.test(protocol) || !site) throw new Refused();
  const isOpen = protocol === 'https:' && !username && !password;
  return {
    number,
    title: plain(title, 200) || site,
    site,
    ...(isOpen && href.length <= 2_048 && { address: href }),
  };
};
const someActivity = only({ web: maybe((value) => value) });
const usedWeb = only({ pages: list((value) => value, 1_000) }) as Check<{
  pages: unknown[];
}>;
/**
 * The pages of the web that an answer used. Nothing: it used none. What can't
 * be read counts as used, so no address in that answer can be pressed.
 */
function pagesOf(activity: unknown): WebPage[] | undefined {
  if (activity === undefined || activity === null) return undefined;
  try {
    const { web } = someActivity(activity);
    if (web === undefined) return undefined;
    return usedWeb(web).pages.flatMap((page) => {
      try {
        return [webPage(page)];
      } catch {
        return [];
      }
    });
  } catch {
    return [];
  }
}

const detail = only({
  thread: only({ ...chat, scope: reads }),
  turns: list(
    only({
      id: uuid,
      // A saved question can be longer than what was asked: words stand in the place of a key.
      question: words(200_000),
      answer: words(1_000_000),
      sources: list(
        only({ id: words(200), title: cut(400), collectionId: words(200) }),
        1_000
      ),
      provider: cut(120),
      model: cut(200),
      createdAt: when,
      hasLearningReceipt: maybe(yesNo),
      // Earlier versions of the question that something was kept of.
      priorReceipts: maybe(list(only({ id: uuid }), 10_000)),
      activity: maybe((value) => value),
      page: maybe((value) => value),
    }),
    300
  ),
}) as Check<{
  thread: Record<string, unknown> & Chat & { scope: unknown };
  turns: {
    id: string;
    question: string;
    answer: string;
    provider: string;
    createdAt: number;
    activity?: unknown;
    page?: unknown;
  }[];
}>;
/** What the person saw of a chat. It goes back to the engine as it came. */
const observed = only({
  thread: only({ scope: (value) => value, linked: maybe(yesNo) }),
  studio: list(only({ id: uuid, updatedAt: when }), 1_000),
}) as Check<{
  thread: { scope: unknown; linked?: boolean };
  studio: unknown[];
}>;

export function openChat(answer: unknown) {
  const { thread, turns } = detail(answer);
  const { scope, ...rest } = thread;
  const { thread: raw, studio } = observed(answer);
  const last = turns.at(-1);
  // A page of the web can still lead an answer that comes after it.
  let isLed = false;
  const shownTurns = turns.map(({ activity, page, ...turn }) => {
    const web = pagesOf(activity);
    isLed ||= web !== undefined;
    const stages = activityOf(activity);
    const files = filesOf(page);
    return {
      ...turn,
      ...(files.length && { files }),
      ...(stages.length && { stages }),
      ...(isLed && { web: web ?? [] }),
    };
  });
  const seen = {
    ...raw,
    studio,
    latest: last ? { id: last.id, createdAt: last.createdAt } : null,
  };
  return {
    title: thread.title,
    observed: seen,
    page: {
      thread: { ...rest, reads: scope },
      turns: shownTurns,
      seen: createHash('sha256').update(JSON.stringify(seen)).digest('hex'),
    },
  };
}

export type Model = {
  provider: string;
  label: string;
  model: string;
  name?: string;
  first?: boolean;
  place: Place;
};
export type Chosen = Pick<Model, 'provider' | 'model' | 'place'>;
export type Models = { models: Model[]; more: unknown[]; usual: Chosen | null };
/**
 * Only the services that Chat can tell the person about. Any other, like a
 * server that a person added in Lumen, has an address that Chat would have to
 * name before a question goes there, and it can't yet.
 */
const known = oneOf(
  'ollama',
  'lmstudio',
  'openai',
  'anthropic',
  'google',
  'tuturuuu-ai'
);
const chosen = only({ provider: known, model, place });
const aModel = only({
  provider: known,
  label: cut(120),
  model,
  name: maybe(cut(200)),
  place,
  first: maybe(yesNo),
});
/** A model with an odd name is left out, and the others stay. */
const fitting =
  (check: Check, most: number): Check<unknown[]> =>
  (value) =>
    list(
      (one) => one,
      10_000
    )(value)
      .flatMap((one) => {
        try {
          return [check(one)];
        } catch {
          return [];
        }
      })
      .slice(0, most);

/**
 * AI is on, Ollama has nothing to answer with, and no saved key is still being
 * checked. With AI off, the list names no service at all.
 */
export const needsModel = ({ models, more }: Models): boolean => {
  const others = more as { provider: string; need: string }[];
  return (
    !models.length &&
    others.some(({ provider }) => provider === 'ollama') &&
    !others.some(({ need }) => need === 'wait')
  );
};

export function modelList(answer: unknown): Models {
  const { models, more, usual } = only({
    models: fitting(aModel, 2_000),
    more: fitting(
      only({
        provider: known,
        label: cut(120),
        need: oneOf('key', 'setup', 'wait'),
      }),
      100
    ),
    usual: only({ ask: orNull((one) => fitting(chosen, 1)([one])[0] ?? null) }),
  })(answer) as Omit<Models, 'usual'> & { usual: { ask: Chosen | null } };
  return { models, more, usual: usual.ask };
}

export const answers = list(
  only({
    chat: uuid,
    run: uuid,
    state: oneOf('waiting', 'writing', 'failed', 'done'),
  }),
  1_000
) as Check<{ chat: string; run: string; state: string }[]>;

/** Which model looks for records that fit a question, and where it runs. */
export type Search = { place: Place | 'unknown'; who?: string };
const index = only({ provider: words(40, /^[a-z0-9-]+$/), model: cut(200) });
export const searchIndex = index as Check<{ provider: string; model: string }>;
export const serverAddress = only({ baseURL: words(2_048) }) as Check<{
  baseURL: string;
}>;

const hereNow = only({
  baseURL: words(2_048),
  label: cut(120),
  models: list((one) => one, 2_000),
});
const installed = only({
  id: model,
  name: maybe(cut(200)),
  kind: maybe(words(40)),
}) as Check<{ id: string; name?: string; kind?: string }>;
/** The models of a program on this Mac. None when its address is somewhere else. */
export function modelsHere(answer: unknown, server: string): Model[] {
  const { baseURL, label, models } = hereNow(answer) as {
    baseURL: string;
    label: string;
    models: unknown[];
  };
  if (!isHere(baseURL)) return [];
  return models.flatMap((one) => {
    try {
      const { id, name, kind } = installed(one);
      if (kind === 'embedding' || EMBEDS.test(id)) return [];
      return [
        {
          provider: server,
          label,
          model: id,
          place: 'device',
          ...(name && { name }),
        },
      ];
    } catch {
      return [];
    }
  });
}
/** It only turns text into numbers for a search, and answers nothing. */
const EMBEDS = /embed|(^|[/:_-])(bge|e5|gte|all-minilm)([:._-]|$)/i;

/** Only `off` says that the program works alone. No word is no answer. */
export const linkState = only({ link: maybe(words(40)) }) as Check<{
  link?: string;
}>;

export const webSwitch = only({ on: yesNo }) as Check<{ on: boolean }>;
/** Whether Lumen looks for changes to records after an answer. */
export const changesSwitch = only({ on: yesNo }) as Check<{ on: boolean }>;

export const isHere = (address: string): boolean => {
  try {
    const { hostname } = new URL(address);
    return ['localhost', '127.0.0.1', '[::1]'].includes(hostname);
  } catch {
    return false;
  }
};

const HIDDEN =
  /[\p{Cc}\u061c\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff\u{e0000}-\u{e007f}]+/gu;
/** A foreign text for one of the app's own questions: one line, no tricks. */
export function plain(text: string, most = 80): string {
  const line = [...text.replace(HIDDEN, ' ').replace(/\s+/g, ' ').trim()];
  return line.length > most
    ? `${line.slice(0, most - 1).join('')}…`
    : line.join('');
}
