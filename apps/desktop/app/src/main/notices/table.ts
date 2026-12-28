import {
  type Choices,
  isChoice,
  type NoticesCall,
  type NoticesCalls,
} from '../../shared/notices/calls.ts';
import type { OwnAnswer } from '../../shared/own-calls.ts';
import type { Web, WebFor } from '../account-web.ts';
import type { Identity } from '../identity.ts';
import type { OwnTable } from '../pages/own-calls.ts';
import { readAccount, writeAccount } from './account.ts';
import type { KnownChoices } from './known.ts';

const CALLS: Record<NoticesCall, string> = {
  state: 'notices.state',
  load: 'notices.load',
  set: 'notices.set',
};

/** Far more than anybody clicks, but an end to a script gone wild. */
const RATE = { most: 30, within: 60_000 };

export type NoticesHost = {
  webFor: WebFor;
  /** The person has chosen this Mac. The account then hears only what somebody opens. */
  isHere(): boolean;
  /** Who is signed in now. Undefined if that cannot be read. */
  person(): Promise<Identity | null | undefined>;
  known: KnownChoices;
  /** The person wants nothing to leave this Mac now. */
  isOffline(): boolean;
  clock?: () => number;
};

const value = (answer: unknown): OwnAnswer => ({ ok: true, value: answer });
const REFUSED: OwnAnswer = { ok: false, why: 'not-allowed' };

/**
 * What the page about notifications may ask. It names a choice from a list and
 * says yes or no. The address, the method and the sign-in stay here, and only
 * yes and no for each choice go back.
 */
export function noticesTable(host: NoticesHost): OwnTable {
  const { webFor, known, clock = Date.now } = host;
  let recent: number[] = [];
  /** One request at a time, so that the last choice wins. */
  let last: Promise<unknown> = Promise.resolve();

  const inTurn = <Answer>(run: () => Promise<Answer>): Promise<Answer> => {
    const now = clock();
    recent = recent.filter((at) => now - at < RATE.within);
    if (recent.length >= RATE.most) throw new Error('Too many requests');
    recent.push(now);
    const mine = last.then(run, run);
    last = mine.catch(() => {});
    return mine;
  };

  /** Runs it for the person who is signed in, and for nobody who comes after. */
  const forPerson = async (
    isCurrent: () => boolean,
    run: (web: Web, person: string) => Promise<Choices | null>,
    isAhead = false
  ): Promise<OwnAnswer> => {
    const before = await host.person();
    // Asked only now, because it may have waited for the one before.
    if (!before || !isCurrent() || host.isOffline()) return REFUSED;
    const web = webFor(before.person, isCurrent, !isAhead);
    const choices = await run(web, before.person);
    const after = await host.person();
    if (!choices || after?.person !== before.person) return REFUSED;
    if (isAhead) known.hold(before.person, choices);
    else known.keep(before.person, choices);
    return value(choices);
  };

  return {
    names: Object.values(CALLS),
    afterClick: [CALLS.set],
    async run(name, given, isCurrent) {
      if (name === CALLS.state) {
        const now = await host.person();
        const answer: NoticesCalls['state']['answer'] = {
          // A sign-in that can't be read is still somebody's.
          signedIn: now !== null,
          known: now === undefined ? null : known.of(now?.person ?? null),
        };
        return value(answer);
      }
      const asked = (given ?? {}) as Record<string, unknown>;
      if (name === CALLS.load) {
        const isAhead = asked.ahead === true;
        // Asked again after each wait, up to the moment before it is sent.
        const mayAsk = () => isCurrent() && !(isAhead && host.isHere());
        if (!mayAsk()) return REFUSED;
        return inTurn(() => forPerson(mayAsk, readAccount, isAhead));
      }
      const { choice, on } = asked;
      if (!isChoice(choice) || typeof on !== 'boolean') return REFUSED;
      return inTurn(() =>
        forPerson(isCurrent, async (web, person) => {
          // Only what this person has seen here can be changed.
          const seen = known.of(person);
          if (!seen) return null;
          await writeAccount(web, choice, on);
          return { ...seen, [choice]: on };
        })
      );
    },
  };
}
