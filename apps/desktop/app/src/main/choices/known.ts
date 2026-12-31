import {
  type AppChoice,
  type AppChoices,
  isLocalChoice,
  type LocalChoice,
  type LocalChoices,
} from '../../shared/choices/calls.ts';

/**
 * What an account said last. `unset` names those that it never chose: they
 * hold what is usual on the website, and must not count as its own choice.
 */
export type KnownChoices = AppChoices & { unset?: AppChoice[] };
/** Null if the account holds something that this app doesn't know. */
export type Found = { value: string; isSet: boolean } | null;

export function withFound(
  before: KnownChoices | null,
  found: readonly (readonly [AppChoice, Found])[]
): KnownChoices {
  const { unset: wasUnset = [], ...choices } = before ?? {};
  const next: Partial<Record<AppChoice, string>> = choices;
  const unset = new Set(wasUnset);
  for (const [choice, one] of found) {
    if (one) next[choice] = one.value;
    else delete next[choice];
    if (one && !one.isSet) unset.add(choice);
    else unset.delete(choice);
  }
  const known = next as AppChoices;
  return unset.size > 0 ? { ...known, unset: [...unset] } : known;
}

/**
 * What counts for an account: its own choice, then the one of this Mac, then
 * what is usual. Settings shows this and Tasks follows it, so they agree.
 */
export function countingFor(
  known: KnownChoices,
  here: LocalChoices
): AppChoices {
  const { unset = [], ...choices } = known;
  const ofHere = unset
    .filter((choice): choice is AppChoice & LocalChoice =>
      isLocalChoice(choice)
    )
    .map((choice) => [choice, here[choice]] as const);
  return { ...choices, ...Object.fromEntries(ofHere) };
}
