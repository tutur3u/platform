import { accountTurns, type TurnsHost } from '../account-turns.ts';
import {
  type AccountPath,
  readAccountAt,
  type WebFor,
} from '../account-web.ts';
import { lockTurn } from '../lock/state.ts';
import type { OwnTable } from '../pages/own-calls.ts';

/** `read` answers null when it isn't sure of what the website said. */
export type AccountReads = Readonly<
  Record<string, { at: AccountPath; read: (answer: unknown) => unknown }>
>;

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Empty when it isn't a time. */
export const timeOf = (value: unknown): string => {
  const time = typeof value === 'string' ? Date.parse(value) : Number.NaN;
  return Number.isFinite(time) ? new Date(time).toISOString() : '';
};

/** Only reads. The page gives neither an address nor a person. */
export function accountReads(
  host: TurnsHost & { webFor: WebFor },
  reads: AccountReads
): OwnTable {
  const turn = accountTurns(
    host,
    { most: 40, within: 60_000 },
    'independent-reads'
  );
  return {
    names: Object.keys(reads),
    async run(name, value, isCurrent) {
      const asked = Object.hasOwn(reads, name) ? reads[name] : undefined;
      if (
        !asked ||
        !isRecord(value) ||
        Object.keys(value).length ||
        host.isOffline()
      )
        return { ok: false, why: 'not-allowed' };
      const generation = lockTurn();
      const current = () =>
        isCurrent() && generation === lockTurn() && !host.isOffline();
      const done = await turn(current, async (person) =>
        asked.read(
          await readAccountAt(host.webFor(person, current, false), asked.at)
        )
      );
      return done && current()
        ? { ok: true, value: done.answer }
        : { ok: false, why: 'failed' };
    },
  };
}
