import type { ActivityStep, ChatActivity, ChatThinking, PlaceCount, ThinkingMode } from '../../chat/types';
import type { MessageKey } from '../i18n/en';

export type StepIcon = 'question' | 'search' | 'read' | 'plan' | 'wait' | 'think' | 'write' | 'check'
  | 'words' | 'links' | 'left' | 'facts' | 'belongs' | 'history' | 'shortened' | 'recall' | 'profile' | 'memories' | 'chats';
export type RowState = 'waiting' | 'running' | 'done' | 'stopped' | 'failed';

/** One line of what is done for an answer. A number or a time that nobody measured is left out, not guessed. */
export interface StepRow {
  icon: StepIcon;
  state: RowState;
  /** Its words. They can name the model. */
  text: MessageKey;
  n?: number;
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
const finder = (steps: readonly ActivityStep[]) => (kind: ActivityStep['kind']) => steps.find((step) => step.kind === kind);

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
  const rows = before(steps);
  if (answer) {
    const total = speed?.totalMs ?? between(answer.elapsedMs, (step('citations') ?? step('complete'))?.elapsedMs);
    const { startMs: start, wordMs: word } = speed ?? {};
    const thought = thinking?.ms ?? (start === undefined ? undefined : (word ?? total!) - start);
    if (start !== undefined) rows.push({ icon: 'wait', state: 'done', text: 'step.waited', ms: start });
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
  return {
    parts: [...(context ? [read(context.count ?? 0)] : []), ...(step('outline') ? [{ text: 'step.planned' } as const] : [])],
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
  const at = (kind: ActivityStep['kind']) => { const index = steps.findIndex((item) => item.kind === kind); return index < 0 ? undefined : progress.at[index]; };
  const { began, word, ended } = progress;
  const [search, context, outline] = [at('search'), at('context'), at('outline')];
  const thinks = thinking?.since ?? (progress.read !== undefined && progress.read !== word ? progress.read : undefined);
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

  if (answer === undefined) rows.push({ icon: 'wait', state: 'waiting', text: 'step.waitNext' });
  else if (word === undefined) rows.push(thinks === undefined ? { icon: 'wait', state: 'running', text: 'step.waiting', since: answer } : { icon: 'think', state: 'running', text: 'step.thinking', since: thinks });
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
