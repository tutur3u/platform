import { type Check, only, orNull, words } from '../pages/check.ts';
import { shaped } from './engine.ts';
import type { Models } from './values.ts';

/** The model that a person chose for Chat in Settings, by its name alone. */
export type Preferred = { provider: string; model: string };

const settings = only({
  values: only({ 'default.ask.provider': orNull(words(200)) }),
}) as Check<{ values: { 'default.ask.provider': string | null } }>;

/** Whether the person turned AI off in Lumen itself. That counts for Chat too. */
export async function isTurnedOff(
  get: (path: string) => Promise<unknown>
): Promise<boolean> {
  const answer = await get('/api/settings');
  const { values } = shaped(() => settings(answer));
  return values['default.ask.provider'] === 'off';
}

/**
 * The list with the person's own choice as the usual model. It counts only
 * while that model is in the list, and only where it runs now. Without one, a
 * page takes a model on this Mac or none, never one elsewhere.
 */
export function withPreferred(
  list: Models,
  preferred: Preferred | null
): Models {
  const found = list.models.find(
    ({ provider, model }) =>
      provider === preferred?.provider && model === preferred.model
  );
  if (!found) return { ...list, usual: null };
  const { provider, model, place } = found;
  return { ...list, usual: { provider, model, place } };
}
