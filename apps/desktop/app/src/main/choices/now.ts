import {
  isLocalChoice,
  type LocalChoices,
  USUAL_LOCAL,
} from '../../shared/choices/calls.ts';
import { countingFor, type KnownChoices } from './known.ts';

type Ask = () => Promise<LocalChoices>;
let ask: Ask = () => Promise.resolve(USUAL_LOCAL);
/** What was given out since `hearing` was told. Any other one is out of date. */
let given = new Set<string>();
const hearing = new Set<() => void>();

/** What the app itself follows now, for whoever uses it. */
export const choicesNow: Ask = async () => {
  const now = await ask();
  given.add(JSON.stringify(now));
  return now;
};
export function choicesFrom(next: Ask): void {
  ask = next;
}

/** `run` is told when they may be others than before. Returns how to stop. */
export function onChoices(run: () => void): () => void {
  hearing.add(run);
  return () => void hearing.delete(run);
}

/** Something about them was saved, or somebody signed in or out. */
export async function choicesChanged(): Promise<void> {
  const now = JSON.stringify(await ask());
  if (given.size > 0 && [...given].every((one) => one === now)) return;
  given = new Set([now]);
  for (const run of hearing) run();
}

/** An account's own choice comes first. What it never said is as on this Mac. */
export function together(
  here: LocalChoices,
  known: KnownChoices | null
): LocalChoices {
  const counting = known ? countingFor(known, here) : {};
  const theirs = Object.entries(counting).filter(([name]) =>
    isLocalChoice(name)
  );
  return { ...here, ...Object.fromEntries(theirs) };
}
