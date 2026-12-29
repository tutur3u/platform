import type { Language } from '../../page/dates.ts';
import { codeFor } from '../chat/engine.ts';
import { type Question, YES } from '../chat/words.ts';
import { lockTurn } from '../lock/state.ts';
import type { Page } from '../pages/bridge.ts';
import type { OwnTable } from '../pages/own-calls.ts';
import type { Row } from '../pages/table.ts';
import {
  Declined,
  Failed,
  LIMIT_MS,
  type Request,
  send,
  shaped,
} from './calls.ts';
import type { ReadHost } from './reads.ts';

export type { Question } from '../chat/words.ts';

/** What a page that changes Lumen's data needs of the app. */
export type ChangeHost = ReadHost & {
  /** Asked right before anything is changed. */
  maySend(): Promise<boolean>;
  /** Asks over the window. The number of the button, and zero for any other end. */
  ask(question: Question): Promise<number>;
  language(): Language;
};

type Values = Record<string, unknown>;
/** One request, as in the table of the pages. Here it may delete too. */
export type Step = Pick<
  Row,
  'changes' | 'sends' | 'takes' | 'values' | 'answer'
> & { request(values: Values): Request };
/** One call of one page, bound to its project, account and engine. */
export type Turn = {
  language: Language;
  /** Reads. A row that changes something is refused. */
  get(row: Step, values: Values): Promise<unknown>;
  /**
   * Changes. Only the engine's own no says afterwards that nothing changed.
   * `last` looks once more, with no other wait between it and the request.
   */
  change(
    row: Step,
    values: Values,
    last?: () => Promise<void>
  ): Promise<unknown>;
  /** Goes on only after a yes. */
  confirm(question: Question): Promise<void>;
  /**
   * What this page deleted, by its id, with what brings it back. Another page,
   * project or account has its own.
   */
  receipts: Map<unknown, unknown>;
};
export type Change = {
  /** Checks what the page sent. It throws before anything is started. */
  values(given: unknown): Values;
  /** It asks the person something over the window. */
  asks?: true;
  /** It follows something else by itself: no click, and it never starts Lumen. */
  follows?: true;
  run(turn: Turn, values: Values): Promise<unknown>;
};

const TITLE_LENGTH = 120;
/** The title as one short line, so that no record writes the question itself. */
export const plain = (title: unknown) => {
  const line = String(title ?? '')
    .replace(/[\p{Cc}\p{Cf}\s]+/gu, ' ')
    .trim();
  const letters = [...line];
  return letters.length > TITLE_LENGTH
    ? `${letters.slice(0, TITLE_LENGTH).join('')}…`
    : line;
};

/** Each was compared with these requests by hand. So is the next one. */
const VERSIONS = ['0.7.0'];

/**
 * The calls of one page that change something, each as `part.name`. Each begins
 * with a click, and one runs at a time, except what only follows an answer. The page names no project: its own one
 * is found as for reading, and looked at again after every wait.
 */
export function createChanges(
  part: string,
  changes: Readonly<Record<string, Change>>,
  host: ChangeHost
): OwnTable {
  const all = new Map(
    Object.entries(changes).map(([name, one]) => [`${part}.${name}`, one])
  );
  let isBusy = false;
  type Kept = {
    project: string;
    isSame: () => boolean;
    receipts: Turn['receipts'];
  };
  const deleted = new WeakMap<Page, Kept>();
  const receiptsOf = (page: Page, project: string, isSame: () => boolean) => {
    const old = deleted.get(page);
    if (old?.project === project && old.isSame()) return old.receipts;
    const receipts: Turn['receipts'] = new Map();
    deleted.set(page, { project, isSame, receipts });
    return receipts;
  };

  const run = async (
    one: Change,
    values: Values,
    isCurrent: () => boolean,
    page: Page
  ) => {
    const isSame = host.turn();
    // Whoever unlocks it later may be somebody else: what waited then ends, also
    // what follows an answer.
    const unlocked = lockTurn();
    const isHere = () =>
      isCurrent() &&
      page.isCurrent() &&
      isSame() &&
      host.isOpen() &&
      lockTurn() === unlocked;
    const stay = () => {
      if (!isHere()) throw new Failed('cancelled');
    };
    stay();
    if (!host.engine() && !one.follows)
      await host.start(isHere).catch(() => false);
    stay();
    const engine = host.engine();
    if (!engine) throw new Failed('offline');
    if (!VERSIONS.includes(engine.version)) throw new Failed('other_version');
    const still = () => {
      stay();
      const now = host.engine();
      if (now?.origin !== engine.origin || now.secret !== engine.secret)
        throw new Failed('offline');
    };
    const project = await host.project(page, engine);
    still();
    const ask = async (row: Step, given: Values, sent?: () => void) => {
      const request = row.request(row.values(given, project));
      if ((request.method === 'GET') === Boolean(row.changes))
        throw new Failed('invalid_request');
      const signal = AbortSignal.timeout(LIMIT_MS);
      const answer = await send(engine, request, project, row, signal, {
        sent,
      });
      still();
      return shaped(() => row.answer(answer, project));
    };
    return one.run(
      {
        language: host.language(),
        receipts: receiptsOf(page, project, isSame),
        get: (row, given) => ask(row, given),
        async change(row, given, last) {
          if (!(await host.maySend())) throw new Failed('unprotected');
          still();
          await last?.();
          still();
          let isSent = false;
          try {
            return await ask(row, given, () => {
              isSent = true;
            });
          } catch (error) {
            if (!isSent || error instanceof Declined) throw error;
            throw new Failed('unknown');
          }
        },
        async confirm(question) {
          if ((await host.ask(question)) !== YES) throw new Failed('cancelled');
          still();
        },
      },
      values
    );
  };

  const names = [...all.keys()];
  const clicked = names.filter((name) => !all.get(name)?.follows);
  return {
    names,
    afterClick: clicked,
    // Nothing is sent any more for a page that the person has left. What only
    // follows an answer goes on, for the same account while the app is open.
    inPlace: clicked,
    asks: names.filter((name) => all.get(name)?.asks),
    async run(name, value, isCurrent, page) {
      const no = (code: string) => ({ ok: true, value: { code } }) as const;
      const one = all.get(name);
      if (!one) return no('invalid_request');
      let values: Values;
      try {
        values = one.values(value);
      } catch {
        return no('invalid_request');
      }
      const waits = !one.follows;
      if (waits && isBusy) return no('busy');
      if (waits) isBusy = true;
      try {
        const made = await run(one, values, isCurrent, page);
        return { ok: true, value: { value: made ?? null } };
      } catch (error) {
        return no(codeFor(error));
      } finally {
        if (waits) isBusy = false;
      }
    },
  };
}
