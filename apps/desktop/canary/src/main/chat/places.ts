import { shaped } from './engine.ts';
import { type Chosen, linkState, type Models } from './values.ts';

/**
 * Whether LM Studio does its work itself. Lumen goes by its address alone, but
 * another computer can be linked with it. Not known counts as no.
 */
export async function isAlone(
  get: (path: string) => Promise<unknown>,
  still: () => void
): Promise<boolean> {
  try {
    const answer = await get('/api/local-providers/lmstudio');
    return shaped(() => linkState(answer)).link === 'off';
  } catch {
    still();
    return false;
  }
}

/** The list as a person is told it: `unsure` where the Mac may not be alone. */
export async function withPlaces(
  list: Models,
  worksAlone: () => Promise<boolean>
): Promise<Models> {
  const { models, usual } = list;
  const isNear = ({ provider, place }: Chosen) =>
    provider === 'lmstudio' && place === 'device';
  const isAny = models.some(isNear) || (usual !== null && isNear(usual));
  if (!isAny || (await worksAlone())) return list;
  const told = <One extends Chosen>(one: One): One =>
    isNear(one) ? { ...one, place: 'unsure' } : one;
  return { ...list, models: models.map(told), usual: usual && told(usual) };
}
