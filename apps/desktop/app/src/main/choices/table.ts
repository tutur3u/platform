import {
  type AppChoice,
  type AppChoices,
  type ChoicesCall,
  type ChoicesCalls,
  choicesOf,
  isAppChoice,
  isChoosingApp,
  isValueOf,
} from '../../shared/choices/calls.ts';
import type { OwnAnswer } from '../../shared/own-calls.ts';
import { accountTurns, type TurnsHost } from '../account-turns.ts';
import type { WebFor } from '../account-web.ts';
import type { KnownAnswer } from '../known-answer.ts';
import type { OwnTable } from '../pages/own-calls.ts';
import { readChoice, writeChoice } from './stored.ts';

const CALLS: Record<ChoicesCall, string> = {
  state: 'choices.state',
  load: 'choices.load',
  set: 'choices.set',
};

export type ChoicesHost = TurnsHost & {
  webFor: WebFor;
  /** The person has chosen this Mac. The account then hears only what somebody opens. */
  isHere(): boolean;
  known: KnownAnswer<AppChoices>;
  /** The website has another usual value for one choice in Vietnamese. */
  readonly language: 'en' | 'vi';
};

const value = (answer: unknown): OwnAnswer => ({ ok: true, value: answer });
const REFUSED: OwnAnswer = { ok: false, why: 'not-allowed' };

/**
 * What the pages about Tasks and Calendar in Settings may ask. They name a
 * choice and a value from the lists in `shared/choices/calls.ts`, and get only
 * such values back. The addresses, what the account holds and the sign-in stay
 * here.
 */
export function choicesTable(host: ChoicesHost): OwnTable {
  const { webFor, known } = host;
  const inTurn = accountTurns(host, { most: 30, within: 60_000 });

  return {
    names: Object.values(CALLS),
    afterClick: [CALLS.set],
    async run(name, given, isCurrent) {
      if (name === CALLS.state) {
        const now = await host.person();
        const answer: ChoicesCalls['state']['answer'] = {
          // A sign-in that can't be read is still somebody's.
          signedIn: now !== null,
          known: now === undefined ? null : known.of(now?.person ?? null),
        };
        return value(answer);
      }
      const asked = (given ?? {}) as Record<string, unknown>;
      if (name === CALLS.load) {
        const { app } = asked;
        const isAhead = asked.ahead === true;
        // Asked again after each wait, up to the moment before it is sent.
        const mayAsk = () => isCurrent() && !(isAhead && host.isHere());
        if (!isChoosingApp(app) || !mayAsk()) return REFUSED;
        const done = await inTurn(mayAsk, async (person, isStill) => {
          const web = webFor(person, mayAsk, !isAhead);
          const answers = await Promise.all(
            choicesOf(app).map(async (choice) => {
              try {
                if (!(await isStill())) return { choice, failed: true };
                const found = await readChoice(web, choice, host.language);
                return { choice, found, failed: false };
              } catch {
                return { choice, failed: true };
              }
            })
          );
          return answers;
        });
        if (!done) return REFUSED;
        const failed = done.answer
          .filter((answer) => answer.failed)
          .map(({ choice }) => choice);
        // Then what was known before is still the best that is there.
        if (failed.length === done.answer.length) throw new Error('No answer');
        const withThese = (before: AppChoices | null): AppChoices => {
          const next: Partial<Record<AppChoice, string>> = { ...before };
          for (const { choice, found } of done.answer)
            if (found) next[choice] = found;
            else delete next[choice];
          return next as AppChoices;
        };
        const { person } = done;
        const next = withThese(known.of(person));
        if (isAhead) known.hold(person, next);
        else known.keep(person, next, withThese(known.savedOf(person)));
        const answer: ChoicesCalls['load']['answer'] = { known: next, failed };
        return value(answer);
      }
      const { choice, value: wanted } = asked;
      if (!isAppChoice(choice) || !isValueOf(choice, wanted)) return REFUSED;
      const done = await inTurn(isCurrent, async (person) => {
        // Only what this person has seen here can be changed.
        const seen = known.of(person);
        if (!seen) return null;
        await writeChoice(webFor(person, isCurrent), choice, wanted);
        return { ...seen, [choice]: wanted } as AppChoices;
      });
      if (!done) return REFUSED;
      known.keep(done.person, done.answer, {
        ...known.savedOf(done.person),
        [choice]: wanted,
      } as AppChoices);
      return value(done.answer);
    },
  };
}
