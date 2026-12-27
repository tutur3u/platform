import type { QueryClient, QueryKey } from '@tanstack/react-query';
import { onChange } from '../../this-mac';

/** Whether a page that is in sight shows this answer. */
export const isSeen = (client: QueryClient, queryKey: QueryKey): boolean =>
  (client
    .getQueryCache()
    .find({ queryKey, exact: true })
    ?.getObserversCount() ?? 0) > 0;

type Known = { signedIn: boolean; known: unknown };
/** One question to the account, with the same options as on its page. */
type Asked = { queryKey: QueryKey; queryFn: () => Promise<unknown> };

const loads = new WeakMap<QueryClient, (() => Promise<void>)[]>();
const isBegun = new WeakSet<QueryClient>();

/**
 * Has the answers of the account ready before a page that shows them is opened.
 * They are asked for after `askAhead`, and again for somebody else.
 */
export function answersAhead(
  client: QueryClient,
  /** What this Mac knows already, and about whom. */
  state: { queryKey: QueryKey; queryFn: () => Promise<Known> },
  questions: readonly Asked[]
): () => void {
  let active = true;
  const { queryKey: stateKey } = state;
  const now = () => client.getQueryData<Known>(stateKey);
  const loadOne = async (asked: Asked) => {
    const one = { queryKey: asked.queryKey, exact: true };
    if (client.getQueryState(one.queryKey)?.status === 'success') return;
    await client.prefetchQuery(asked);
    if (!active) return;
    // Opened meanwhile, so it is asked as from any open page.
    if (isSeen(client, one.queryKey)) await client.refetchQueries(one);
    // The page asks again when it opens, and only then says what failed.
    else if (client.getQueryState(one.queryKey)?.status === 'error')
      client.removeQueries(one);
  };
  const load = async () => {
    if (!active) return;
    await client.prefetchQuery(state);
    if (active && now()?.signedIn) await Promise.all(questions.map(loadOne));
  };
  loads.set(client, [...(loads.get(client) ?? []), load]);
  void client.prefetchQuery(state);
  // Somebody may have signed in or out, and then the open page asks for them.
  const unsubscribe = onChange(async () => {
    if (!active) return;
    const before = now();
    await client.invalidateQueries({
      queryKey: stateKey,
      exact: true,
      refetchType: 'all',
    });
    if (!active) return;
    const after = now();
    // What is known belongs to one person. Once it is gone, so are they.
    const isOther = !after?.signedIn || (before?.known && !after.known);
    for (const { queryKey } of questions) {
      const one = { queryKey, exact: true };
      if (!isOther) void client.invalidateQueries(one);
      // An open page asks again, and shows nothing of before until then.
      else if (isSeen(client, queryKey)) void client.resetQueries(one);
      else client.removeQueries(one);
    }
    if (isBegun.has(client) && (isOther || !before?.signedIn)) await load();
  });
  return () => {
    active = false;
    unsubscribe();
  };
}

/** Asks for all of them. Nothing on this Mac or in the account changes by it. */
export async function askAhead(client: QueryClient): Promise<void> {
  if (isBegun.has(client)) return;
  isBegun.add(client);
  await Promise.all((loads.get(client) ?? []).map((load) => load()));
}
