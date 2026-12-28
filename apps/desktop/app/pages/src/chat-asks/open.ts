import type { ChatScope, ChatTurn } from '../chat/types';
import { taggedOutside } from '../chat-tags/note';
import { reachOf } from '../chat/scope-links';
import type { Store } from '../db/store';
import { quietTurns } from '../generate/quiet-turns';
import { recordAccess, sentThrough } from '../generate/record-access';
import { organizationLens } from '../profile/lens';
import { cardOf } from './types';

/**
 * The messages whose card can be answered now. An answer repeats the question and the option, so a card goes with its message:
 * once the chat may not read a record any more, or it was deleted, no model gets the one or the other. `linked` says whether
 * linked records of other datasets go along in this chat now.
 */
export function openCards(store: Store, scope: ChatScope, linked: boolean, turns: readonly ChatTurn[]): ReadonlySet<string> {
  const cards = turns.flatMap((turn, at) => cardOf(turn.activity?.ask) && !turn.activity?.unread ? [at] : []);
  if (!cards.length) return new Set();
  const all = scope.kind === 'all';
  // What a person tagged from outside counts as it does for the answer: here only, and until the chat is limited to something else.
  const reach = { scope, links: reachOf(scope, linked), tagged: { ...taggedOutside(turns, all ? undefined : scope), asked: new Set<string>() } };
  const access = recordAccess(store, reach, organizationLens(store, '', undefined, all), sentThrough(turns));
  const quiet = quietTurns(store, () => recordAccess(store, reach)).of(turns, access);
  return new Set(cards.filter((at) => quiet[at] === 'none').map((at) => turns[at]!.id));
}
