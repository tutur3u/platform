import {
  type ChoicesCall,
  type ChoicesCalls,
  choicesOf,
  isAppChoice,
  isChoosingApp,
  isLocalChoice,
  isMacChoice,
  isValueOf,
} from '../../shared/choices/calls.ts';
import type { OwnAnswer } from '../../shared/own-calls.ts';
import { accountTurns, type TurnsHost } from '../account-turns.ts';
import type { WebFor } from '../account-web.ts';
import type { KnownAnswer } from '../known-answer.ts';
import type { OwnTable } from '../pages/own-calls.ts';
import { countingFor, type KnownChoices, withFound } from './known.ts';
import type { OwnChoices } from './own.ts';
import { readChoice, writeChoice } from './stored.ts';

const CALLS: Record<ChoicesCall, string> = {
  state: 'choices.state',
  load: 'choices.load',
  set: 'choices.set',
  setHere: 'choices.setHere',
};

export type ChoicesHost = TurnsHost & {
  webFor: WebFor;
  /** The person has chosen this Mac. The account then hears only what somebody opens. */
  isHere(): boolean;
  known: KnownAnswer<KnownChoices>;
  own: OwnChoices;
  /** What is known or chosen may be something else now. */
  changed(): void;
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
  const { webFor, known, own } = host;
  const inTurn = accountTurns(host, { most: 30, within: 60_000 });
  const shown = (said: KnownChoices) => countingFor(said, own.all());

  return {
    names: [...Object.values(CALLS), 'calendar.display'],
    afterClick: [CALLS.set, CALLS.setHere],
    async run(name, given, isCurrent) {
      if (name === 'calendar.display') {
        if (
          !isCurrent() ||
          !given ||
          typeof given !== 'object' ||
          Array.isArray(given) ||
          Object.keys(given).length
        )
          return REFUSED;
        const local = own.all();
        return value({
          first: local['calendar.firstDay'],
          hours: local['calendar.hours'],
          view: local['calendar.view'],
        });
      }
      if (name === CALLS.state) {
        const now = await host.person();
        const said = now ? known.of(now.person) : null;
        // Nobody is signed in, so what somebody said goes.
        if (now === null) known.of(null);
        const answer: ChoicesCalls['state']['answer'] = {
          // A sign-in that can't be read is still somebody's.
          signedIn: now !== null,
          known: said && shown(said),
          here: own.all(),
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
                if (await isStill()) {
                  const found = await readChoice(web, choice, host.language);
                  return { choice, found, failed: false };
                }
              } catch {
                // As if it wasn't asked.
              }
              return { choice, found: null, failed: true };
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
        const withThese = (before: KnownChoices | null) =>
          withFound(
            before,
            done.answer.map(({ choice, found }) => [choice, found] as const)
          );
        const { person } = done;
        const next = withThese(known.of(person));
        if (isAhead) known.hold(person, next);
        else known.keep(person, next, withThese(known.savedOf(person)));
        host.changed();
        const answer: ChoicesCalls['load']['answer'] = {
          known: shown(next),
          failed,
        };
        return value(answer);
      }
      const { choice, value: wanted } = asked;
      if (name === CALLS.setHere) {
        if (!isLocalChoice(choice) || !isValueOf(choice, wanted))
          return REFUSED;
        // With an account, its own choice counts, and this would seem to do nothing.
        const counts = isMacChoice(choice) || (await host.person()) === null;
        if (!counts || !isCurrent()) return REFUSED;
        const answer: ChoicesCalls['setHere']['answer'] = own.set(
          choice,
          wanted
        );
        host.changed();
        return value(answer);
      }
      if (!isAppChoice(choice) || !isValueOf(choice, wanted)) return REFUSED;
      const chosen = [[choice, { value: wanted, isSet: true }]] as const;
      const done = await inTurn(isCurrent, async (person) => {
        // Only what this person has seen here can be changed.
        const seen = known.of(person);
        if (!seen) return null;
        await writeChoice(webFor(person, isCurrent), choice, wanted);
        return withFound(seen, chosen);
      });
      if (!done) return REFUSED;
      const { person, answer } = done;
      known.keep(person, answer, withFound(known.savedOf(person), chosen));
      host.changed();
      return value(shown(answer));
    },
  };
}
