import type { Session } from './contract.ts';

/**
 * What the engine still works on, in every project at once. The question names
 * no project: the first one may be deleted, and then the engine refuses every
 * question that is asked in its name. Throws for anything but a clear list, so
 * nobody takes an engine that says nothing for an idle one.
 */
export async function heldBy(
  { origin, secret }: Pick<Session, 'origin' | 'secret'>,
  limitMs: number
): Promise<string[]> {
  const answer = await fetch(`${origin}/api/held`, {
    headers: { 'x-lumen-token': secret },
    redirect: 'error',
    signal: AbortSignal.timeout(limitMs),
  });
  if (!answer.ok) throw new Error('The engine refused');
  const list: unknown = await answer.json();
  if (!Array.isArray(list)) throw new Error('Not a list');
  return list.map((one: { why?: unknown } | null) => {
    if (typeof one?.why !== 'string') throw new Error('Not a reason');
    return one.why;
  });
}
