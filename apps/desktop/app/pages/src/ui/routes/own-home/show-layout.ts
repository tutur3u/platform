import type { QueryClient } from '@tanstack/react-query';
import type { Snapshot } from '../../../../../src/shared/habits';
import type { LayoutSnapshot } from '../../../../../src/shared/home-layout';

const layoutKey = (session?: string) => ['home-layout', session];

/** The layout that is on the screen. Compare it to see whether another was saved since. */
export const shownLayout = (client: QueryClient, session?: string) => client.getQueryData(layoutKey(session));

/** Home gets the logs of its own cards only, so a layout that was saved needs them again. */
export async function showLayout(client: QueryClient, session: string, snapshot: LayoutSnapshot) {
  client.setQueryData(layoutKey(session), snapshot);
  const cards = { queryKey: ['private-home-cards'] };
  // A first read that is still under way would otherwise answer for the layout before.
  await client.cancelQueries(cards);
  await client.invalidateQueries(cards);
}

/**
 * Shows what a log has answered. If the layout changed meanwhile, the answer may be for the cards of
 * before. Then what is on the screen stays, and this ends once the cards have come with the log in
 * them, also if another layout replaces the question on the way. It ends too if they fail to come.
 */
export async function showAnswer(
  client: QueryClient,
  key: string[],
  answer: Snapshot,
  { session, before, sent, isCurrent }: {
    session?: string;
    /** The layout and the revision that the log was sent with. */
    before: unknown;
    sent: string;
    /** False once nobody waits for it, so that it never asks for a page that is gone. */
    isCurrent: () => boolean;
  }
) {
  if (shownLayout(client, session) !== before) {
    const isOld = () => {
      const state = client.getQueryState<Snapshot>(key);
      return state?.status === 'success' && state.data?.revision === sent;
    };
    // Whoever saves a layout stops the question that is under way, and then there is a newer one.
    do {
      await client.invalidateQueries({ queryKey: key }, { cancelRefetch: false });
    } while (isCurrent() && isOld());
    return;
  }
  void client.cancelQueries({ queryKey: key });
  client.setQueryData(key, answer);
}
