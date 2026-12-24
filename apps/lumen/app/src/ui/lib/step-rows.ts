import type { ActivityNow, ActivityStep, ChatActivity, ChatThinking, LookupStep, PlaceCount, ThinkingMode } from '../../chat/types';
import type { MessageKey } from '../i18n/en';

export type StepIcon = 'question' | 'search' | 'read' | 'open' | 'web' | 'plan' | 'wait' | 'think' | 'write' | 'check'
  | 'words' | 'links' | 'left' | 'facts' | 'belongs' | 'history' | 'shortened' | 'recall' | 'profile' | 'memories' | 'chats';
export type RowState = 'waiting' | 'running' | 'done' | 'stopped' | 'failed';

/** One line of what is done for an answer. A number or a time that nobody measured is left out, not guessed. */
export interface StepRow {
  icon: StepIcon;
  state: RowState;
  /** Its words. They can name the model. */
  text: MessageKey;
  n?: number;
  /** What was searched for, while the answer is made. What went to the web stays, unless a record's words are in it. */
  words?: string;
  /** How long this step alone took. */
  ms?: number;
  /** When it began, on the clock of this page, while it runs. */
  since?: number;
  places?: readonly PlaceCount[];
  /** Belongs to the row above, and has no time of its own. */
  note?: true;
}

/** When this page saw each thing happen, on its own clock. It goes with the message. */
export interface Progress {
  began: number;
  /** One for each step, in the same order. */
  at: readonly number[];
  now?: 'question' | 'search';
  places?: readonly PlaceCount[];
  /** What is being looked up, how many lookups were over before it began, and since when. */
  looking?: { list: NonNullable<ActivityNow['looking']>; after: number; since?: number };
  /** The first of the model's reply, shown or not. */
  read?: number;
  /** The first visible word. */
  word?: number;
  /** Stopped or failed. */
  ended?: number;
}

export interface LiveMessage {
  mode?: ThinkingMode;
  steps?: readonly ActivityStep[];
  progress?: Progress;
  thinking?: Pick<ChatThinking, 'text' | 'kind'> & { since: number; until?: number };
}

/** Shorter than this says nothing to a person. */
export const WORTH_SAYING = 50;

const between = (from: number | undefined, to: number | undefined) => from === undefined || to === undefined ? undefined : Math.max(0, to - from);
const finder = (steps: readonly ActivityStep[]) => (kind: ActivityStep['kind']) => steps.find((step) => step.kind === kind && !step.lookup);

const searched = (of: number | undefined): Pick<StepRow, 'text' | 'n'> =>
  of === undefined ? { text: 'step.searched' } : { text: of === 1 ? 'step.searchedOne' : 'step.searchedMany', n: of };
const read = (n: number, running = false): Pick<StepRow, 'text' | 'n'> =>
  !n ? { text: 'step.readNone' } : { text: n === 1 ? (running ? 'step.readingOne' : 'step.readOne') : running ? 'step.readingMany' : 'step.readMany', n };

/** What went along with the question or was left out of it, below the records. */
const NOTES = ['words', 'links', 'left', 'facts', 'belongs', 'history', 'shortened', 'recall', 'profile', 'memories', 'chats'] as const;
/** These say something also when nothing was counted. */
const UNCOUNTED: readonly string[] = ['words', 'profile'];

function notes(steps: readonly ActivityStep[]): StepRow[] {
  const step = finder(steps);
  return NOTES.flatMap((icon) => {
    const found = step(icon);
    if (!found || (!found.count && !UNCOUNTED.includes(icon))) return [];
    return [{ icon, state: 'done', note: true, n: found.count, text: icon === 'belongs' && found.count === 1 ? 'activity.belongsOne' : `activity.${icon}` } satisfies StepRow];
  });
}

const LOOKUPS = { search: 'search', open: 'open', linked: 'links', history: 'history' } as const;

const webWords = ({ kind, words, held, failed }: Omit<LookupStep, 'searches'>): MessageKey => held ? (words ? 'activity.web.heldWords' : 'activity.web.held') : failed ? 'activity.web.failed'
  : kind === 'open' ? (words ? 'activity.web.open' : 'activity.web.opened') : words ? 'activity.web.words' : 'activity.web.search';

/** What the model looked up before it answered, in its order. Their time is part of the wait for the model. */
function lookups(steps: readonly ActivityStep[]): StepRow[] {
  return steps.flatMap(({ lookup, count }): StepRow[] => {
    if (!lookup) return [];
    if (lookup.web) return [{ icon: lookup.failed || lookup.held ? 'words' : 'web', state: 'done', words: lookup.words, text: webWords(lookup) }];
    if (lookup.failed) return [{ icon: 'words', state: 'done', text: 'activity.lookup.failed' }];
    const { kind, words, searches, noMeaning } = lookup;
    const several = searches && searches.length > 1;
    return [
      several ? { icon: 'search', state: 'done', n: count, words: `${searches.length}`, text: count === 1 ? 'activity.lookup.manyOne' : 'activity.lookup.many' }
        : { icon: LOOKUPS[kind], state: 'done', n: count, words, text: words ? 'activity.lookup.words' : `activity.lookup.${kind}` },
      // What was searched for is known only while the answer is made.
      ...(several ? searches.flatMap((part): StepRow[] => part.words ? [{ icon: 'search', state: 'done', note: true, text: 'activity.lookup.one', words: part.words, n: part.count }] : []) : []),
      ...(noMeaning ? [{ icon: 'words', state: 'done', note: true, text: 'activity.lookup.noMeaning' } satisfies StepRow] : []),
    ];
  });
}

/** One search or other lookup in the short list under the running step, with what it found. */
export interface SearchRow {
  /** The same from the moment it is asked for until it is over, so its row stays and only gets its number. */
  key: string;
  icon: StepIcon;
  state: 'running' | 'done' | 'failed';
  text: MessageKey;
  /** What it searches for. It stands in place of `text`. */
  words?: string;
  /** Records found. Absent while it runs, and where nothing is counted. */
  n?: number;
  /** How many searches stand below it as one. */
  of?: number;
  /** A record that several of them found counts once, so `n` is not their sum. */
  different?: true;
  child?: true;
  note?: true;
  /** What went to the web, or did not. `text` says it with the words in it, and all of them show. */
  web?: true;
}

/** More rows than this make the list jump more than it says. The earlier ones are in the full list. */
const SHOWN = 8;
const NAMES = { search: 'search.again', open: 'search.open', linked: 'search.linked', history: 'search.history' } as const;

/** What is searched for an answer on its way: the question itself first, then what the model asked for, each with what it found. */
export function searchRows({ steps = [], progress }: LiveMessage): SearchRow[] {
  if (!progress) return [];
  const step = finder(steps);
  const context = step('context');
  const looked = steps.filter(({ lookup }) => lookup);
  const { list = [], after = 0 } = progress.looking ?? {};
  const one = (at: number, lookup: Omit<LookupStep, 'searches'> & { searches?: readonly { words?: string; count?: number }[] }, over: boolean, count?: number): SearchRow[] => {
    const { kind, words, searches, failed, noMeaning } = lookup;
    const key = `${at}`;
    const state = failed ? 'failed' : over ? 'done' : 'running';
    if (lookup.web) return [{ key, icon: failed || lookup.held ? 'words' : 'web', state: 'done', text: webWords(lookup), words, web: true }];
    if (!searches || searches.length < 2) return [{ key, icon: LOOKUPS[kind], state, text: NAMES[kind], words, n: over && kind !== 'history' ? count : undefined },
      ...(noMeaning ? [{ key: `${key} note`, icon: 'words', state: 'done', text: 'activity.lookup.noMeaning', child: true, note: true } satisfies SearchRow] : [])];
    return [{ key, icon: 'search', state, text: 'search.many', of: searches.length, n: over ? count : undefined, different: true },
      ...searches.map((part, index): SearchRow => ({ key: `${key} ${index}`, icon: 'search', state, text: 'search.again', words: part.words, n: over ? part.count : undefined, child: true })),
      ...(noMeaning ? [{ key: `${key} note`, icon: 'words', state: 'done', text: 'activity.lookup.noMeaning', child: true, note: true } satisfies SearchRow] : [])];
  };
  const groups: SearchRow[][] = [
    [{ key: 'question', icon: 'search', state: context ? 'done' : 'running', text: 'search.question', n: context?.count }],
    ...looked.map(({ lookup, count }, at) => one(at, lookup!, true, count)),
    // A step that arrived takes the place of its row.
    ...list.map((item, at) => ({ item, at: after + at })).filter(({ at }) => at >= looked.length).map(({ item, at }) => one(at, item, false)),
  ];
  let left = SHOWN;
  return groups.reverse().filter((group, index) => (left -= group.length) >= 0 || !index).reverse().flat();
}

/** The steps up to the request for the answer, which are over. */
function before(steps: readonly ActivityStep[]): StepRow[] {
  const step = finder(steps);
  const [search, context, outline, answer] = [step('search'), step('context'), step('outline'), step('answer')];
  return [
    ...(search || context ? [{ icon: 'search', state: 'done', ...searched(context?.of), ms: between(search?.elapsedMs, context?.elapsedMs) } satisfies StepRow] : []),
    ...(context ? [{ icon: 'read', state: 'done', ...read(context.count ?? 0) } satisfies StepRow] : []),
    ...notes(steps),
    ...(outline ? [{ icon: 'plan', state: 'done', text: 'step.planned', ms: between(outline.elapsedMs, answer?.elapsedMs) } satisfies StepRow] : []),
  ];
}

/** Every step of a stored answer with its own time. Answers from before something was measured go without it. */
export function finishedRows({ steps, speed, thinking, summary }: ChatActivity): StepRow[] {
  const step = finder(steps);
  const answer = step('answer');
  const looked = lookups(steps);
  const rows = [...before(steps), ...looked];
  if (answer) {
    const total = speed?.totalMs ?? between(answer.elapsedMs, (step('citations') ?? step('complete'))?.elapsedMs);
    const { startMs: start, wordMs: word } = speed ?? {};
    // Between the first sign of the model and its answer it also looked things up, so without thoughts all of it is waiting.
    const waited = looked.length && !thinking ? word ?? start : start;
    const thought = thinking?.ms ?? (start === undefined || looked.length ? undefined : (word ?? total!) - start);
    if (start !== undefined) rows.push({ icon: 'wait', state: 'done', text: 'step.waited', ms: waited });
    if (thinking || summary || (thought ?? 0) >= WORTH_SAYING) rows.push({ icon: 'think', state: 'done', text: 'step.thought', ms: thought });
    rows.push(start === undefined && speed ? { icon: 'write', state: 'done', text: 'step.answered', ms: total }
      : { icon: 'write', state: 'done', text: 'step.wrote', ms: start === undefined ? total : between(word ?? total, total) });
  }
  const checked = step('citations')?.count;
  if (checked) rows.push({ icon: 'check', state: 'done', text: 'step.checked', n: checked });
  return rows;
}

/** The one line for a finished answer: how much was read, whether it was planned, and how long all of it took. */
export function headline({ steps }: ChatActivity): { parts: Pick<StepRow, 'text' | 'n'>[]; ms?: number } {
  const step = finder(steps);
  const context = step('context');
  const looked = steps.flatMap(({ lookup }) => lookup && !lookup.web && !lookup.failed ? [lookup] : []);
  const searches = looked.reduce((sum, { kind, searches }) => sum + (kind === 'search' ? searches?.length || 1 : 0), 0);
  const web = steps.filter(({ lookup }) => lookup?.web && lookup.kind === 'search' && !lookup.failed && !lookup.held).length;
  const opened = looked.filter(({ kind }) => kind === 'open').length;
  return {
    parts: [...(context ? [read(context.count ?? 0)] : []), ...(step('outline') ? [{ text: 'step.planned' } as const] : []),
      // The same words as in the rows while it worked.
      ...(searches ? [{ text: searches === 1 ? 'search.manyOne' : 'search.many', n: searches } as const] : []),
      ...(opened ? [{ text: opened === 1 ? 'activity.openedOne' : 'activity.openedMany', n: opened } as const] : []),
      ...(looked.some(({ kind }) => kind === 'linked') ? [{ text: 'activity.openedLinked' } as const] : []), ...(looked.some(({ kind }) => kind === 'history') ? [{ text: 'activity.openedHistory' } as const] : []),
      ...(web ? [{ text: web === 1 ? 'activity.webOne' : 'activity.webMany', n: web } as const] : [])],
    ms: step('complete')?.elapsedMs,
  };
}

/**
 * The steps of an answer on its way: those that are over, the one that runs and those that will certainly follow, so the
 * list keeps its height. After a stop or a failure, the step that ran says so and nothing follows it.
 */
export function liveRows({ mode, steps = [], progress, thinking }: LiveMessage, failed = false): StepRow[] {
  if (!progress) return [];
  const step = finder(steps);
  const at = (kind: ActivityStep['kind']) => { const index = steps.findIndex((item) => item.kind === kind && !item.lookup); return index < 0 ? undefined : progress.at[index]; };
  const { began, word, ended } = progress;
  const [search, context, outline] = [at('search'), at('context'), at('outline')];
  const looked = lookups(steps);
  const lookedAt = looked.length ? progress.at[steps.findLastIndex(({ lookup }) => lookup)] : undefined;
  // What it asked for runs until its step is here.
  const running = progress.looking?.list.slice(Math.max(0, steps.filter(({ lookup }) => lookup).length - progress.looking.after)) ?? [];
  // After a lookup it is the model's turn again, and its thinking goes on once it says so.
  const thinks = looked.length && word === undefined ? progress.read : thinking?.since ?? (progress.read !== undefined && progress.read !== word ? progress.read : undefined);
  // A model that replies was asked, also when its step did not get here.
  const answer = at('answer') ?? thinks ?? word;
  const count = step('context')?.count ?? 0;
  const [searchedRow, , ...rest] = before(steps);
  const rows: StepRow[] = [];

  if (context === undefined && answer === undefined) {
    const question = progress.now === 'question';
    rows.push({ icon: question ? 'question' : 'search', state: 'running', text: question ? 'step.question' : 'step.searching', since: search ?? began });
    rows.push({ icon: 'read', state: 'waiting', text: 'step.readNext' });
  } else if (context !== undefined) {
    const over = outline ?? answer;
    rows.push(searchedRow!, over === undefined ? { icon: 'read', state: 'running', ...read(count, true), places: progress.places, since: context }
      : { icon: 'read', state: 'done', ...read(count), places: progress.places });
  }
  // They are for someone who opens the list, once it is folded or over.
  if (word !== undefined || ended !== undefined) rows.push(...rest.filter(({ note }) => note));

  if (outline !== undefined) rows.push(answer === undefined ? { icon: 'plan', state: 'running', text: 'step.planning', since: outline } : rest.find(({ icon }) => icon === 'plan')!);
  else if (mode === 'research') rows.push({ icon: 'plan', state: 'waiting', text: 'step.planNext' });

  rows.push(...looked);
  if (answer === undefined) rows.push({ icon: 'wait', state: 'waiting', text: 'step.waitNext' });
  else if (word === undefined && running.length) rows.push({ icon: LOOKUPS[running[0]!.kind], state: 'running', text: running.some(({ kind }) => kind === 'search') ? 'step.searching' : 'step.lookingUp', since: progress.looking!.since ?? answer });
  else if (word === undefined) rows.push(thinks === undefined ? { icon: 'wait', state: 'running', text: 'step.waiting', since: lookedAt ?? answer } : { icon: 'think', state: 'running', text: 'step.thinking', since: thinks });
  else {
    rows.push({ icon: 'wait', state: 'done', text: 'step.waited', ms: between(answer, thinks ?? word) });
    const thought = between(thinks, thinking?.until ?? word);
    if (thinking || (thought ?? 0) >= WORTH_SAYING) rows.push({ icon: 'think', state: 'done', text: 'step.thought', ms: thought });
  }
  rows.push(word === undefined ? { icon: 'write', state: 'waiting', text: 'step.writeNext' } : { icon: 'write', state: 'running', text: 'step.writing', since: word });

  if (ended === undefined) return rows;
  return rows.flatMap((row) => row.state === 'waiting' ? [] : row.state === 'running'
    ? [{ ...row, state: failed ? 'failed' : 'stopped', since: undefined, ms: between(row.since, ended) } satisfies StepRow] : [row]);
}
